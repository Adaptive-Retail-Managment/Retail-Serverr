import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import { OpenAiService } from './openai.service';

describe('OpenAiService retail summaries', () => {
  const makeService = () => new OpenAiService(new ConfigService({}));

  it('returns an unavailable response when no client is configured', async () => {
    await expect(makeService().explainRetailSummary({ sales: 0 })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('requests a bounded, non-stored summary from the supplied data', async () => {
    const create = jest.fn().mockResolvedValue({ output_text: 'Sales were steady.' });
    const service = makeService();
    Object.assign(service, { client: { responses: { create } } });
    await expect(service.explainRetailSummary({ sales: 12 })).resolves.toBe('Sales were steady.');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ input: '{"sales":12}', store: false, max_output_tokens: 500 }),
    );
  });

  it('returns an unavailable response when the provider fails', async () => {
    const service = makeService();
    Object.assign(service, {
      client: { responses: { create: jest.fn().mockRejectedValue(new Error()) } },
    });
    await expect(service.explainRetailSummary({})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
