import { IsEmail, IsOptional, IsString, IsUUID, Matches, Length, MaxLength, MinLength } from 'class-validator';

export class RequestVendorLoginCodeDto {
  @IsEmail() email!: string;
}

export class LoginDto {
  @IsString()
  @MinLength(3)
  @MaxLength(320)
  email!: string;

  @IsString()
  @MinLength(6)
  password!: string;

  @IsOptional() @IsString() @MaxLength(128) deviceToken?: string;
}

export class StaffEnrollmentDto {
  @IsUUID('4') challengeId!: string;
  @IsString() @Matches(/^[A-Za-z0-9_-]{32,64}$/) setupCode!: string;
}

export class StaffVerificationDto {
  @IsUUID('4') challengeId!: string;
  @IsString() @Matches(/^\d{6}$/) code!: string;
}

export class VerifyVendorLoginDto {
  @IsString() @MaxLength(64) challengeId!: string;
  @IsString() @Length(6, 6) code!: string;
  @IsString() @MinLength(32) @MaxLength(128) deviceToken!: string;
}

export class VerifyVendorLoginLinkDto {
  @IsString() @Length(43, 43) token!: string;
  @IsString() @MinLength(32) @MaxLength(128) deviceToken!: string;
}
