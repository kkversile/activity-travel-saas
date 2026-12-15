ALTER TABLE "AdminReportSchedule"
    ADD COLUMN "lastAttachmentName" TEXT,
    ADD COLUMN "lastEmailSubject" TEXT,
    ADD COLUMN "lastSmtpAcceptedAt" TIMESTAMP(3),
    ADD COLUMN "lastMessageId" TEXT;
