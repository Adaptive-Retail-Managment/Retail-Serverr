import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { DateRangeQueryDto } from './date-range.dto';

describe('DateRangeQueryDto', () => {
  it('validates correct date range', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      startDate: '2024-01-01',
      endDate: '2024-12-31',
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it('validates when startDate equals endDate', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      startDate: '2024-01-01',
      endDate: '2024-01-01',
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it('rejects when startDate is after endDate', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      startDate: '2024-12-31',
      endDate: '2024-01-01',
    });

    const errors = await validate(dto);

    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.constraints).toHaveProperty('isDateRangeValid');
  });

  it('rejects invalid startDate format', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      startDate: 'not-a-date',
      endDate: '2024-12-31',
    });

    const errors = await validate(dto);

    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.constraints).toHaveProperty('isDateString');
  });

  it('rejects invalid endDate format', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      startDate: '2024-01-01',
      endDate: 'not-a-date',
    });

    const errors = await validate(dto);

    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.constraints).toHaveProperty('isDateString');
  });

  it('rejects missing startDate', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      endDate: '2024-12-31',
    });

    const errors = await validate(dto);

    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.constraints).toHaveProperty('isNotEmpty');
  });

  it('rejects missing endDate', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      startDate: '2024-01-01',
    });

    const errors = await validate(dto);

    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.constraints).toHaveProperty('isNotEmpty');
  });

  it('trims time component from ISO date-time strings', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      startDate: '2024-01-01T10:30:00Z',
      endDate: '2024-12-31T23:59:59Z',
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
    expect(dto.startDate).toBe('2024-01-01');
    expect(dto.endDate).toBe('2024-12-31');
  });

  it('accepts ISO date format with time component after transform', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      startDate: '2024-01-01T00:00:00.000Z',
      endDate: '2024-12-31T23:59:59.999Z',
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it('rejects empty string startDate', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      startDate: '',
      endDate: '2024-12-31',
    });

    const errors = await validate(dto);

    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects empty string endDate', async () => {
    const dto = plainToInstance(DateRangeQueryDto, {
      startDate: '2024-01-01',
      endDate: '',
    });

    const errors = await validate(dto);

    expect(errors.length).toBeGreaterThan(0);
  });
});
