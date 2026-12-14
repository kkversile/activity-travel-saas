import { ArrayMaxSize, ArrayMinSize, ArrayUnique, Equals, IsArray, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { MAX_SUGGESTED_PHOTOS, PhotoSelection } from '../common/suggested-photos';

export class PhotoSearchDto {
  @IsString() @MaxLength(200) query!: string;
  @IsOptional() @IsString() @MaxLength(80) city?: string;
}
export class WebPhotoSearchDto extends PhotoSearchDto {
  @IsOptional() @IsString() @MaxLength(200) activity?: string;
}
export class PhotoSelectionDto implements PhotoSelection {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_SUGGESTED_PHOTOS) @ArrayUnique()
  @Matches(/^\d{1,12}:[0-9a-f]{40}$/, { each: true }) ids!: string[];
  @IsOptional() @IsString() @MaxLength(53) coverId?: string;
  @Equals(true) confirmed!: boolean;
}
export class ImportPhotosDto extends PhotoSelectionDto {
  @IsUUID() revisionId!: string;
}
