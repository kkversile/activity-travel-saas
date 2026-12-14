import { ScheduleModule } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { AdminReportsService } from './admin-reports.service';
import { AdminReportSchedulesService } from './admin-report-schedules.service';

describe('AdminReportSchedulesService cron', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('checks for due reports at 9:00:00 a.m. IST on Monday', async () => {
    const dueAt = new Date('2026-12-14T03:30:00.000Z');
    jest.useFakeTimers({ now: dueAt.getTime() - 1000 });
    jest.replaceProperty(process, 'env', {
      ...process.env,
      SMTP_HOST: 'mail.example.test',
      SMTP_USER: 'reports@example.test',
      SMTP_PASSWORD: 'test-password',
    });
    const findMany = jest.fn().mockResolvedValue([]);
    const module = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        AdminReportSchedulesService,
        { provide: AdminReportsService, useValue: {} },
        { provide: PrismaService, useValue: { adminReportSchedule: { findMany, updateMany: jest.fn().mockResolvedValue({ count: 0 }) } } },
      ],
    }).compile();

    try {
      await module.init();
      expect(findMany).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1000);

      expect(findMany).toHaveBeenCalledTimes(1);
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { enabled: true, nextRunAt: { lte: dueAt } },
      }));
    } finally {
      await module.close();
    }
  });
});
