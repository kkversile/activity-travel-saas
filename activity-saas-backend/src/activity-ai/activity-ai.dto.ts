import { IsArray, IsIn, IsObject, IsOptional, IsString, Length, MaxLength, ValidateNested } from 'class-validator';
import { PhotoSelectionDto } from './photo-selection.dto';
import { Type } from 'class-transformer';
import { listingRewriteToneLabels, type ListingDescriptionContext, type ListingRewriteTone } from '../common/listing-rewrite-tones';

export class ActivityAiGenerateDto {
  @IsString() @MaxLength(160) activityName!: string;
  @IsOptional() @IsString() @MaxLength(80) city?: string;
  @IsOptional() @IsString() @MaxLength(80) state?: string;
  @IsOptional() @IsString() @MaxLength(80) country?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @MaxLength(80) language?: string;
  @IsOptional() @IsString() @MaxLength(2000) vendorNotes?: string;
  @IsOptional() @IsIn(['FILL_MISSING', 'REFRESH_DESCRIPTION']) mode?: 'FILL_MISSING' | 'REFRESH_DESCRIPTION';
  @IsOptional() @IsArray() @IsString({ each: true }) @MaxLength(80, { each: true }) selectedFields?: string[];
  @IsOptional() @IsObject() currentFields?: Record<string, unknown>;
}
export const listingRewriteLimits = { title: 80, summary: 160, description: 10000, highlights: 1000, inclusion: 5000, exclusion: 5000, thingsToKnow: 10000 } as const;
export class ListingDescriptionContextDto implements ListingDescriptionContext {
  @IsOptional() @IsString() @MaxLength(80) title?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @MaxLength(80) destination?: string;
  @IsOptional() @IsString() @MaxLength(160) summary?: string;
  @IsOptional() @IsString() @MaxLength(listingRewriteLimits.description) description?: string;
}

export class ActivityAiRewriteDto {
  @IsIn(Object.keys(listingRewriteLimits)) field!: keyof typeof listingRewriteLimits;
  @IsString() @MaxLength(10000) text!: string;
  @IsOptional() @IsIn(Object.keys(listingRewriteToneLabels)) tone?: ListingRewriteTone;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ListingDescriptionContextDto) context?: ListingDescriptionContextDto;
}
export class ActivityAiLocationCandidateDto {
  @IsString() @Length(3, 200) query!: string;
}

export class ActivityAiValidateDto { @IsObject() draft!: Record<string, unknown>; }
export class ActivityAiPrepareImportDto { @IsObject() draft!: Record<string, unknown>; @IsOptional() @IsObject() supplierData?: Record<string, unknown>; }
export class ActivityAiAcceptDto { @IsString() @IsIn(['description', 'highlights', 'important_information', 'things_to_carry', 'safety_measures', 'terms', 'how_to_redeem', 'additional_information', 'option']) field!: string; @IsOptional() @IsString() @MaxLength(10000) value?: string; @IsOptional() @IsArray() @IsString({ each: true }) values?: string[]; @IsOptional() @IsObject() option?: Record<string, unknown>; }
export class ActivityAiReviewDto {
  @IsObject() draft!: Record<string, unknown>;
  @IsOptional() @IsObject() provenance?: Record<string, unknown>;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ActivityAiAcceptDto) acceptedChanges?: ActivityAiAcceptDto[];
  @IsOptional() @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true }) acceptedFields?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true }) rejectedFields?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) @MaxLength(100, { each: true }) modifiedFields?: string[];
}
export class ActivityAiSaveDraftDto extends ActivityAiReviewDto {
  @IsString() @MaxLength(120) generationId!: string;
  @IsOptional() @ValidateNested() @Type(() => PhotoSelectionDto) photos?: PhotoSelectionDto;
}
export class ActivityAiCompleteImportDto extends ActivityAiReviewDto {
  @IsString() @MaxLength(120) generationId!: string;
  @IsObject() supplierData!: Record<string, unknown>;
}
