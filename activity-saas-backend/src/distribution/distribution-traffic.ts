import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { NextFunction, Request, Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { DistributionAuthContext } from './distribution.types';

@Injectable()
export class DistributionTraffic implements NestMiddleware {
  private readonly log = new Logger(DistributionTraffic.name);
  constructor(private readonly prisma: PrismaService) {}

  use(req: Request & { distributionContext?: DistributionAuthContext }, res: Response, next: NextFunction) {
    res.once('finish', () => {
      const channelId = req.distributionContext?.channelId;
      if (!channelId) return;
      const minute = new Date();
      minute.setUTCSeconds(0, 0);
      const errors = res.statusCode >= 400 ? 1 : 0;
      void this.prisma.$executeRaw`
        WITH delta AS (
          SELECT ${channelId}::text AS "channelId", ${minute}::timestamp AS minute, ${errors}::int AS errors
        ), minute_count AS (
          INSERT INTO "DistributionTrafficMinute" ("channelId", "minute", calls, errors)
          SELECT "channelId", minute, 1, errors FROM delta WHERE true
          ON CONFLICT ("channelId", "minute") DO UPDATE SET
            calls = "DistributionTrafficMinute".calls + 1,
            errors = "DistributionTrafficMinute".errors + EXCLUDED.errors
          RETURNING "channelId"
        )
        INSERT INTO "DistributionTrafficDay" ("channelId", day, calls, errors)
        SELECT "channelId", minute::date, 1, errors FROM delta WHERE EXISTS (SELECT 1 FROM minute_count)
        ON CONFLICT ("channelId", day) DO UPDATE SET
          calls = "DistributionTrafficDay".calls + 1,
          errors = "DistributionTrafficDay".errors + EXCLUDED.errors
      `.catch(() => this.log.warn('Could not record distribution request count'));
    });
    next();
  }

  @Cron('17 * * * *')
  async expireOldCounts() {
    const now = Date.now();
    await this.prisma.$transaction([
      this.prisma.distributionTrafficMinute.deleteMany({ where: { minute: { lt: new Date(now - 48 * 3600000) } } }),
      this.prisma.distributionTrafficDay.deleteMany({ where: { day: { lt: new Date(new Date(now - 366 * 86400000).toISOString().slice(0, 10)) } } }),
    ]);
  }
}
