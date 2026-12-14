import { Body, Controller, Get, Param, ParseEnumPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { IsBoolean, IsString, MaxLength, MinLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/roles.guard';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { Permissions } from '../common/permissions.decorator';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../common/auth.types';
import { PRODUCT_ENTRY_VERSION, PRODUCT_SUBTYPES } from '../common/product-entry-contract';
import { importChoices } from '../common/product-import-contract';
import { ProductDestinationsService } from './product-destinations.service';
import { ProductGuideLanguagesService } from './product-guide-languages.service';
import { ProductReferenceAvailabilityService } from './product-reference-availability.service';
import { ReferenceChoiceKind } from '../common/catalogue-reference-availability';

export class ReferenceStatusDto {
  @IsString() @MinLength(1) @MaxLength(500) key!: string;
  @IsBoolean() active!: boolean;
  @IsString() @MinLength(5) @MaxLength(500) reason!: string;
}

@Controller('product-entry')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.VENDOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class ProductReferenceController {
  constructor(private readonly destinations: ProductDestinationsService, private readonly guideLanguages: ProductGuideLanguagesService,
    private readonly availability: ProductReferenceAvailabilityService) {}
  @Get('reference') @Permissions('product.view')
  async reference() {
    const [destinations, languages] = await Promise.all([this.destinations.list(), this.guideLanguages.reference()]);
    return { version: PRODUCT_ENTRY_VERSION, destinations, ...languages, subtypes: PRODUCT_SUBTYPES, choices: importChoices };
  }
  @Get('availability/:kind') @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions('product.view')
  listAvailability(@Param('kind', new ParseEnumPipe(ReferenceChoiceKind)) kind: ReferenceChoiceKind) {
    return this.availability.list(kind);
  }
  @Get('availability/:kind/usage') @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions('product.view')
  usage(@Param('kind', new ParseEnumPipe(ReferenceChoiceKind)) kind: ReferenceChoiceKind, @Query('key') key: string) {
    return this.availability.usage(kind, key);
  }
  @Patch('availability/:kind/status') @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions('platform.settings.manage')
  setStatus(@CurrentUser() actor: AuthUser, @Param('kind', new ParseEnumPipe(ReferenceChoiceKind)) kind: ReferenceChoiceKind,
    @Body() input: ReferenceStatusDto) {
    return this.availability.setActive(actor, kind, input);
  }
  @Post('guide-languages') @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions('platform.settings.manage')
  addLanguage(@CurrentUser() actor: AuthUser, @Body('name') name: unknown) { return this.guideLanguages.add(actor, name); }
  @Post('destinations') @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions('platform.settings.manage')
  add(@CurrentUser() actor: AuthUser, @Body() input: unknown) { return this.destinations.add(actor, input); }
}
