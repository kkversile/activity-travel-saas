import { ArrayMaxSize, ArrayMinSize, ArrayUnique, Equals, IsArray, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { MAX_SUGGESTED_PHOTOS, PhotoSelection } from '../common/suggested-photos';

export class PhotoSearchDto {
  @IsString() @MaxLength(200) query!: string;
  @IsOptional() @IsString() @MaxLength(80) city?: string;
}
export class WebPhotoSearchDto extends PhotoSearchDto {
  @IsOptional() @IsString() @MaxLength(200) activity?: string;
}
class WebPermissionDto {
  @Matches(/^web:[a-f0-9]{64}$/) id!: string;
  @IsString() @MaxLength(16000) proof!: string;
  @IsOptional() @IsString() @MaxLength(200) credit?: string;
}
export class PhotoSelectionDto implements PhotoSelection {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_SUGGESTED_PHOTOS) @ArrayUnique()
  @Matches(/^(?:\d{1,12}:[0-9a-f]{40}|web:[0-9a-f]{64})$/, { each: true }) ids!: string[];
  @IsOptional() @IsString() @MaxLength(68) coverId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_SUGGESTED_PHOTOS)
  @ValidateNested({ each: true }) @Type(() => WebPermissionDto) web?: WebPermissionDto[];
  @Equals(true) confirmed!: boolean;
}
export class ImportPhotosDto extends PhotoSelectionDto {
  @IsUUID() revisionId!: string;
}
