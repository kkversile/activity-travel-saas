import { ScheduleModule } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import nodemailer from 'nodemailer';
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

  it.each([
    { error: { code: 'ECONNECTION', command: 'CONN' }, status: 'UNCONFIRMED' },
    { error: { code: 'ETIMEDOUT', command: 'CONN' }, status: 'UNCONFIRMED' },
    { error: { code: 'EMESSAGE', responseCode: 550, command: 'DATA' }, status: 'FAILED' },
    { error: { code: 'EAUTH' }, status: 'FAILED' },
  ])('records $status for the SMTP outcome $error', async ({ error, status }) => {
    const now = new Date('2026-12-14T03:30:00Z');
    jest.useFakeTimers({ now });
    jest.replaceProperty(process, 'env', {
      ...process.env, SMTP_HOST: 'mail.example.test', SMTP_USER: 'reports@example.test', SMTP_PASSWORD: 'test-password',
    });
    const sendMail = jest.fn().mockRejectedValue(Object.assign(new Error('SMTP attempt ended'), error));
    jest.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail, close: jest.fn() } as never);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const db = {
      adminReportSchedule: {
        updateMany,
        findMany: jest.fn().mockResolvedValue([{ userId: 'admin', reportId: 'vendors', format: 'CSV', nextRunAt: now }]),
      },
      user: { findUnique: jest.fn().mockResolvedValue({
        id: 'admin', role: 'ADMIN', active: true, email: 'admin@example.test', mustChangePassword: false,
      }) },
    };
    const reports = {
      list: () => [{ id: 'vendors', name: 'Vendor performance' }],
      download: async () => ({ columns: ['Vendor'], rows: [] }),
    };
    const service = new AdminReportSchedulesService(db as unknown as PrismaService, reports as unknown as AdminReportsService);
    jest.spyOn(service['log'], 'warn').mockImplementation(() => undefined);

    await service.dispatch(now);

    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'admin@example.test' }));
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ lastStatus: 'SENDING', lastRecipientEmail: 'admin@example.test' }),
    }));
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { userId: 'admin', reportId: 'vendors', lastRunAt: now, lastStatus: { in: ['PREPARING', 'SENDING'] } },
      data: { lastStatus: status },
    });
  });
});
