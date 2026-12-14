-- CreateTable
CREATE TABLE "PaymentGatewayConfig" (
    "id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "trigger" TEXT NOT NULL DEFAULT 'COMPLETED',
    "weekday" INTEGER NOT NULL DEFAULT 2,
    "cycle" TEXT NOT NULL DEFAULT 'WEEKLY',
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentGatewayConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentOrder" (
    "id" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "agentTenantId" TEXT NOT NULL,
    "vendorTenantId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "booking" TEXT NOT NULL DEFAULT 'UNPAID',
    "slaMinutes" INTEGER NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "vendorNet" DECIMAL(14,2) NOT NULL,
    "state" TEXT NOT NULL,
    "method" TEXT,
    "trigger" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "cycle" TEXT NOT NULL,
    "deadline" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentTransaction" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "method" TEXT,
    "reference" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentWebhookEvent" (
    "eventId" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("eventId")
);

-- CreateIndex
CREATE INDEX "PaymentOrder_vendorTenantId_outletId_updatedAt_idx" ON "PaymentOrder"("vendorTenantId", "outletId", "updatedAt");

-- CreateIndex
CREATE INDEX "PaymentOrder_state_deadline_idx" ON "PaymentOrder"("state", "deadline");

-- CreateIndex
CREATE INDEX "PaymentOrder_state_dueAt_idx" ON "PaymentOrder"("state", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentOrder_agentTenantId_requestKey_key" ON "PaymentOrder"("agentTenantId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentTransaction_reference_key" ON "PaymentTransaction"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentTransaction_orderId_version_key" ON "PaymentTransaction"("orderId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentWebhookEvent_transactionId_key" ON "PaymentWebhookEvent"("transactionId");

-- AddForeignKey
ALTER TABLE "PaymentTransaction" ADD CONSTRAINT "PaymentTransaction_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PaymentOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentWebhookEvent" ADD CONSTRAINT "PaymentWebhookEvent_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "PaymentTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
