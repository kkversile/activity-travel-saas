import { IsInt, IsString, Max, MaxLength, Min } from 'class-validator';

class SettingVersionDto {
  @IsInt() @Min(0) version!: number;
}

export class ReviewSlaDto extends SettingVersionDto {
  @IsInt() @Min(1) @Max(720) qcHours!: number;
  @IsInt() @Min(1) @Max(720) vendorKycHours!: number;
  @IsInt() @Min(1) @Max(720) supportFirstResponseHours!: number;
}

export class CompanySettingsDto extends SettingVersionDto {
  @IsString() @MaxLength(160) legalName!: string;
  @IsString() @MaxLength(15) gstin!: string;
}

export class NotificationDraftDto {
  @IsString() @MaxLength(180) subject!: string;
  @IsString() @MaxLength(4000) body!: string;
}

export class NotificationTemplateDto extends NotificationDraftDto {
  @IsInt() @Min(0) version!: number;
}

