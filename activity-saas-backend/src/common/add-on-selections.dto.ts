import { ArrayMaxSize, ArrayUnique, IsArray, IsInt, IsOptional, IsUUID, Max, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class BookingAddOn {
  @IsUUID('4') id!: string;
  @IsInt() @Min(1) @Max(25) quantity!: number;
}

export class AddOnSelectionsDto {
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ArrayUnique((entry: BookingAddOn) => entry?.id)
  @ValidateNested({ each: true }) @Type(() => BookingAddOn)
  addOns?: BookingAddOn[];
}

