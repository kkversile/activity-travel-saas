import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { listingRewriteToneLabels, type ListingRewriteTone } from '../common/listing-rewrite-tones';
import { listingKeys, type ListingKey } from '../common/listing-draft';

class ListingSubject {
  @IsString() @Length(3, 160) title!: string;
  @IsString() @MaxLength(250) destination!: string;
  @IsString() @MaxLength(150) category!: string;
}
export class ListingDraftDto extends ListingSubject {
  @IsIn(Object.keys(listingRewriteToneLabels)) tone!: ListingRewriteTone;
  @IsString() @MaxLength(10000) shortDescription!: string;
  @IsString() @MaxLength(10000) description!: string;
  @IsString() @MaxLength(10000) highlights!: string;
  @IsString() @MaxLength(10000) included!: string;
  @IsString() @MaxLength(10000) notIncluded!: string;
  @IsString() @MaxLength(10000) thingsToKnow!: string;
  @IsOptional() @IsIn(listingKeys) field?: ListingKey;
}
export class IllustrationDto extends ListingSubject {
  @IsUUID() revisionId!: string;
  @IsIn(['Scenic landscape', 'Activity overview', 'Close-up detail']) style!: string;
  @IsString() @MaxLength(400) instructions!: string;
  @IsIn([1, 2]) count!: number;
  @IsOptional() @IsBoolean() regenerate?: boolean;
}
export class AcceptIllustrationDto {
  @IsUUID() revisionId!: string;
  @IsUUID() previewId!: string;
  @IsIn([true]) confirmed!: boolean;
}
