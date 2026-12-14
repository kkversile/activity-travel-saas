import { IsNumber, IsOptional, IsString, Length, Max, Min } from 'class-validator';

export class SaveActivityLocationDto {
  @IsString() @Length(1, 180) name!: string;
  @IsString() @Length(1, 500) address!: string;
  @IsOptional() @IsString() @Length(3, 500) searchName?: string;
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lon!: number;
}
