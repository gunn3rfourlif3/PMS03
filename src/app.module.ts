import { StaffModule } from '@modules/staff/staff.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ObservabilityModule } from './common/observability/observability.module';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';

// Infrastructure
import { DatabaseModule } from './common/database/database.module';
import { TenancyModule } from './common/tenancy/tenancy.module';
import { QueueModule } from './common/queue/queue.module';

// Auth
import { AuthModule } from './modules/auth/auth.module';

// Domain modules (modular monolith — clean boundaries, single deploy)
import { IdentityModule } from './modules/identity/identity.module';
import { ExpensesModule } from './modules/expenses/expenses.module';
import { OwnersModule } from './modules/owners/owners.module';
import { PropertiesModule } from './modules/properties/properties.module';
import { LeasingModule } from './modules/leasing/leasing.module';
import { ListingsModule } from './modules/listings/listings.module';
import { InspectionsModule } from './modules/inspections/inspections.module';
import { BillingModule } from './modules/billing/billing.module';
import { AccountingModule } from './modules/accounting/accounting.module';
import { MaintenanceModule } from './modules/maintenance/maintenance.module';
import { UtilitiesModule } from './modules/utilities/utilities.module';
import { DeploymentController } from './common/config/deployment.controller';
import { StatementsModule } from './modules/statements/statements.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { CommsModule } from './modules/comms/comms.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ReportingModule } from './modules/reporting/reporting.module';
import { ApiKeysModule } from './modules/api-keys/api-keys.module';
import { MeModule } from './modules/me/me.module';
import { BrandingModule } from './modules/branding/branding.module';
import { ServiceProvidersModule } from './modules/service-providers/service-providers.module';
import { LeadsModule } from './modules/leads/leads.module';
import { MediaModule } from './modules/media/media.module';
import { ProofOfPaymentModule } from './modules/proof-of-payment/proof-of-payment.module';
import { LeaseAgreementModule } from './modules/lease-agreement/lease-agreement.module';
import { DocumentAiModule } from './providers/document-ai/document-ai.module';
import { LeaseParsingModule } from './modules/lease-parsing/lease-parsing.module';
import { AgentsModule } from './modules/agents/agents.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { PartnersModule } from './modules/partners/partners.module';
import { DebiCheckModule } from './modules/debicheck/debicheck.module';
import { KycModule } from './providers/kyc/kyc.module';
import { PartnerApplicationsModule } from './modules/partner-applications/partner-applications.module';
import { OnboardingModule } from '@modules/onboarding/onboarding.module';
import { AgenciesModule } from '@modules/agencies/agencies.module';
import { ChangelogModule } from '@modules/changelog/changelog.module';
import { ImportsModule } from '@modules/imports/imports.module';
import { HostsModule } from './modules/hosts/hosts.module';

// Cross-cutting provider layers
import { PaymentModule } from './providers/payment/payment.module';
import { PolicyModule } from './providers/policy/policy.module';
import { NotificationProvidersModule } from './providers/notification/notification-providers.module';
import { StorageModule } from './providers/storage/storage.module';
import { EsignModule } from './providers/esign/esign.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ObservabilityModule,
    // Global rate limit: 120 requests / minute / IP. (Use a Redis storage in
    // multi-instance production so the limit is shared across instances.)
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }]),
    DatabaseModule,
    QueueModule,
    TenancyModule,
    AuthModule,
    PaymentModule,
    PolicyModule,
    NotificationProvidersModule,
    StorageModule,
    EsignModule,
    IdentityModule,
    ExpensesModule,
    OwnersModule,
    PropertiesModule,
    LeasingModule,
    ListingsModule,
    InspectionsModule,
    BillingModule,
    AccountingModule,
    MaintenanceModule,
    UtilitiesModule,
    StatementsModule,
    DocumentsModule,
    CommsModule,
    NotificationsModule,
    ReportingModule,
    ApiKeysModule,
    MeModule,
    BrandingModule,
    ServiceProvidersModule,
    LeadsModule,
    MediaModule,
    ProofOfPaymentModule,
    LeaseAgreementModule,
    DocumentAiModule,
    LeaseParsingModule,
    StaffModule,
    AgentsModule,
    SubscriptionsModule,
    PartnersModule,
    DebiCheckModule,
    KycModule,
    PartnerApplicationsModule,
    OnboardingModule,
    AgenciesModule,
    ChangelogModule,
    ImportsModule,
    HostsModule,
  ],
  controllers: [DeploymentController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
