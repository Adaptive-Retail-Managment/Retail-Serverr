import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
  IsDateString,
  IsNotEmpty,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

/**
 * Custom validator to ensure startDate is before or equal to endDate.
 */
@ValidatorConstraint({ name: 'isDateRangeValid', async: false })
export class IsDateRangeValidConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments) {
    const object = args.object as DateRangeQueryDto;
    const start = new Date(object.startDate);
    const end = new Date(object.endDate);
    return start <= end;
  }

  defaultMessage(_args: ValidationArguments) {
    return 'startDate must be before or equal to endDate';
  }
}

/**
 * Decorator to apply the date range validation.
 */
export function IsDateRangeValid(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName: propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsDateRangeValidConstraint,
    });
  };
}

/**
 * Base DTO for date-range filtering across all reports.
 * Ensures start date is before or equal to end date.
 */
export class DateRangeQueryDto {
  @ApiProperty({
    description: 'Start date (ISO 8601 format, date only)',
    example: '2024-01-01',
  })
  @IsDateString(undefined, { message: 'startDate must be a valid ISO 8601 date' })
  @IsNotEmpty({ message: 'startDate is required' })
  @Transform(({ value }) => {
    // Ensure we treat the value as a date-only string
    if (typeof value === 'string') {
      return value.split('T')[0];
    }
    return value;
  })
  startDate!: string;

  @ApiProperty({
    description: 'End date (ISO 8601 format, date only)',
    example: '2024-12-31',
  })
  @IsDateString(undefined, { message: 'endDate must be a valid ISO 8601 date' })
  @IsNotEmpty({ message: 'endDate is required' })
  @Transform(({ value }) => {
    // Ensure we treat the value as a date-only string
    if (typeof value === 'string') {
      return value.split('T')[0];
    }
    return value;
  })
  @IsDateRangeValid({ message: 'startDate must be before or equal to endDate' })
  endDate!: string;
}
