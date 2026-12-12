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
        INSERT INTO "DistributionTrafficMinute" ("channelId", "minute", calls, errors)
        VALUES (${channelId}, ${minute}, 1, ${errors})
        ON CONFLICT ("channelId", "minute") DO UPDATE SET
          calls = "DistributionTrafficMinute".calls + 1,
          errors = "DistributionTrafficMinute".errors + EXCLUDED.errors
      `.catch(() => this.log.warn('Could not record distribution request count'));
    });
    next();
  }

  @Cron('17 * * * *')
  async expireOldCounts() {
    await this.prisma.distributionTrafficMinute.deleteMany({ where: { minute: { lt: new Date(Date.now() - 48 * 3600000) } } });
  }
}
