import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { OpenActivityLocation, Prisma, UserRole } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNumber,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PartialType } from '@nestjs/swagger';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/roles.guard';
import { Roles } from '../common/roles.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Permissions } from '../common/permissions.decorator';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../common/auth.types';
import { activityLocationKey as key } from '../common/activity-location-matching';

class Filters {
  @IsString() @MaxLength(150) q: string;
  @IsString() @MaxLength(100) state: string;
  @IsString() @MaxLength(100) category: string;
  @IsString() @MaxLength(100) source: string;
  @IsString() @MaxLength(100) addressPrecision: string;
  @IsString() @MaxLength(100) pinType: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(1000000) page: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) size: number;
}
class LocationQuery extends PartialType(Filters) {}

export class LocationInput {
  @IsString() @MinLength(2) @MaxLength(180) name: string;
  @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) @MaxLength(200, { each: true }) aliases: string[];
  @IsString() @MaxLength(400) address: string;
  @IsString() @MaxLength(120) locality: string;
  @IsString() @MaxLength(100) state: string;
  @Matches(/^IN-[A-Z]{2}$/) stateCode: string;
  @IsString() @MaxLength(100) category: string;
  @IsNumber() @Min(-90) @Max(90) lat: number;
  @IsNumber() @Min(-180) @Max(180) lon: number;
  @IsString() @MaxLength(100) addressPrecision: string;
  @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(1000) sourceUrl: string;
}

function present(row: OpenActivityLocation) {
  const { verificationDetails, aliasKeys, nameKey, addressKey, ...data } = row;
  return {
    ...data,
    version: createHash('sha256')
      .update(JSON.stringify(Object.entries(data).sort(([a], [b]) => a.localeCompare(b))))
      .digest('hex'),
  };
}

@Controller('admin/locations')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
@Permissions('product.edit')
export class LocationsController {
  constructor(
    private db: PrismaService,
    private audit: AuditService,
  ) {}

  @Get('filters')
  async filters() {
    const table = this.db.openActivityLocation;
    const [states, categories, sources, precisions, pins, count] = await Promise.all([
      table.groupBy({ by: ['state', 'stateCode'], orderBy: { state: 'asc' } }),
      table.groupBy({ by: ['category'], orderBy: { category: 'asc' } }),
      table.groupBy({ by: ['source'], orderBy: { source: 'asc' } }),
      table.groupBy({ by: ['addressPrecision'], orderBy: { addressPrecision: 'asc' } }),
      table.groupBy({ by: ['pinType'], orderBy: { pinType: 'asc' } }),
      table.count(),
    ]);
    return {
      states,
      category: categories.map((r) => r.category),
      source: sources.map((r) => r.source),
      addressPrecision: precisions.map((r) => r.addressPrecision),
      pinType: pins.map((r) => r.pinType),
      count,
    };
  }

  @Get()
  async list(@Query() query: LocationQuery) {
    const { page = 1, size = 25, q = '', ...filters } = query;
    const parts: Prisma.Sql[] = [];
    for (const field of ['state', 'category', 'source', 'addressPrecision', 'pinType'] as const) {
      if (filters[field]) parts.push(Prisma.sql`${Prisma.raw('"' + field + '"')} = ${filters[field]}`);
    }
    if (q.trim()) {
      const needle = key(q) || q.trim().toLowerCase();
      const raw = q.trim().toLowerCase();
      parts.push(Prisma.sql`(strpos("nameKey",${needle})>0 OR strpos("addressKey",${needle})>0
        OR strpos(array_to_string("aliasKeys",','),${needle})>0
        OR strpos(lower(concat_ws(',',id,"sourceKey",locality,state,category,"stateCode")),${raw})>0)`);
    }
    const where = parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, ' AND ')}` : Prisma.empty;
    const [counts, rows] = await this.db.$transaction(
      [
        this.db.$queryRaw<
          { total: number }[]
        >`SELECT count(*)::int AS total FROM "OpenActivityLocation" ${where}`,
        this.db.$queryRaw<OpenActivityLocation[]>`SELECT * FROM "OpenActivityLocation" ${where}
        ORDER BY "nameKey",id LIMIT ${size} OFFSET ${(page - 1) * size}`,
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return { total: counts[0].total, page, size, items: rows.map(present) };
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    const row = await this.db.openActivityLocation.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Location not found');
    return present(row);
  }

  @Post()
  create(@CurrentUser() actor: AuthUser, @Body() input: LocationInput) {
    return this.change(actor, input);
  }

  @Put(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Headers('if-match') version: string,
    @Body() input: LocationInput,
  ) {
    return this.change(actor, input, id, version);
  }

  @Delete(':id')
  remove(@CurrentUser() actor: AuthUser, @Param('id') id: string, @Headers('if-match') version: string) {
    return this.change(actor, null, id, version);
  }

  private change(actor: AuthUser, input: LocationInput | null, id?: string, version?: string) {
    return this.db.$transaction(async (tx) => {
      // Serialize catalogue writes so alias checks and version checks stay valid.
      await tx.$executeRaw`LOCK TABLE "OpenActivityLocation" IN SHARE ROW EXCLUSIVE MODE`;
      const table = tx.openActivityLocation;
      const before = id ? await table.findUnique({ where: { id } }) : null;
      if (id && !before) throw new NotFoundException('Location not found');
      if (before && present(before).version !== version)
        throw new ConflictException('Location changed. Reload before saving.');
      const log = (action: string, row: OpenActivityLocation) =>
        this.audit.write(tx, {
          actor,
          action: 'LOCATION_' + action,
          entityType: 'OpenActivityLocation',
          entityId: row.id,
          beforeState: before,
          afterState: input ? row : undefined,
        });
      if (!input && before) {
        await table.delete({ where: { id: before.id } });
        await log('DELETED', before);
        return { id: before.id };
      }
      if (!input) throw new BadRequestException();
      const { lat, lon, stateCode } = input;
      const name = input.name.trim(),
        address = input.address.trim(),
        locality = input.locality.trim(),
        state = input.state.trim(),
        category = input.category.trim(),
        addressPrecision = input.addressPrecision.trim();
      const nameKey = key(name),
        addressKey = key(address);
      if (nameKey.length < 2 || !addressKey || !key(locality) || !key(state) || !key(category))
        throw new BadRequestException('Enter a name, address, locality, state and category.');
      if (
        ![
          'Nearby mapped locality',
          'Admin supplied address',
          'Tagged locality',
          before?.addressPrecision,
        ].includes(addressPrecision)
      )
        throw new BadRequestException('Select an address precision.');
      const aliases = [...new Set(input.aliases.map((x) => x.trim()).filter(Boolean))];
      const aliasKeys = [...new Set(aliases.map(key))].filter((x) => x && x !== nameKey);
      const keys = [nameKey, ...aliasKeys];
      const stateConflict = await table.findFirst({
        where: {
          OR: [
            { stateCode, state: { not: state } },
            { state, stateCode: { not: stateCode } },
          ],
        },
      });
      if (stateConflict) throw new BadRequestException('State and code do not match the catalogue.');
      const added = keys.filter((k) => !before || ![before.nameKey, ...before.aliasKeys].includes(k));
      if (
        await table.findFirst({
          where: {
            id: { not: id },
            OR: [{ nameKey: { in: added } }, { aliasKeys: { hasSome: added } }, { lat, lon }],
          },
        })
      )
        throw new ConflictException('A location already uses that name, alias or pin.');
      const moved = before && (lat !== before.lat || lon !== before.lon);
      const changedAddress =
        before && (address !== before.address || locality !== before.locality || state !== before.state);
      if (changedAddress && !['Nearby mapped locality', 'Admin supplied address'].includes(addressPrecision))
        throw new BadRequestException(
          'Choose nearby locality or admin supplied address for the new address.',
        );
      const data = {
        name,
        nameKey,
        aliases,
        aliasKeys,
        address,
        addressKey,
        locality,
        state,
        stateCode,
        category,
        lat,
        lon,
        addressPrecision,
      };
      const manual = {
        verification: 'Admin supplied, unverified',
        verificationDetails: {
          meetingPoint: { status: 'unverified' },
          publicEntrance: { status: 'unverified' },
        },
      };
      const row = before
        ? await table.update({
            where: { id: before.id },
            data: {
              ...data,
              ...(before.source === 'Admin' ? { sourceUrl: input.sourceUrl } : {}),
              ...(moved || changedAddress || before.name !== name ? manual : {}),
              ...(moved ? { pinType: 'Admin supplied point' } : {}),
            },
          })
        : await table.create({
            data: {
              ...data,
              ...manual,
              sourceKey: 'admin:' + randomUUID(),
              source: 'Admin',
              sourceUrl: input.sourceUrl,
              license: 'Rights unspecified',
              licenseUrl: '',
              osmUrl: '',
              pinType: 'Admin supplied point',
            },
          });
      await log(before ? 'UPDATED' : 'CREATED', row);
      return present(row);
    });
  }
}
