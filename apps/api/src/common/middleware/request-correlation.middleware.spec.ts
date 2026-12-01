import {
  CORRELATION_HEADER,
  resolveCorrelationId,
  RequestCorrelationMiddleware,
} from './request-correlation.middleware';
import { runWithCorrelationId, getCorrelationId } from '../context/request-context';

// ---------------------------------------------------------------------------
// UUID v4 pattern used to assert generated IDs.
// ---------------------------------------------------------------------------
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function req(headerValue?: string | string[]): {
  headers: Record<string, string | string[] | undefined>;
} {
  return {
    headers: headerValue === undefined ? {} : { [CORRELATION_HEADER]: headerValue },
  };
}

// ---------------------------------------------------------------------------
// resolveCorrelationId — pure function tests
// ---------------------------------------------------------------------------

describe('resolveCorrelationId', () => {
  describe('valid incoming X-Request-Id', () => {
    it('accepts a plain alphanumeric ID', () => {
      expect(resolveCorrelationId(req('abc123'))).toBe('abc123');
    });

    it('accepts an ID with allowed special characters (. _ : -)', () => {
      expect(resolveCorrelationId(req('req.id_1:2-3'))).toBe('req.id_1:2-3');
    });

    it('accepts a UUID v4 string', () => {
      const id = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
      expect(resolveCorrelationId(req(id))).toBe(id);
    });

    it('accepts an ID of exactly 128 characters', () => {
      const id = 'a'.repeat(128);
      expect(resolveCorrelationId(req(id))).toBe(id);
    });

    it('trims surrounding whitespace before validating', () => {
      expect(resolveCorrelationId(req('  valid123  '))).toBe('valid123');
    });
  });

  describe('missing or empty header generates a UUID', () => {
    it('generates a UUID when header is absent', () => {
      expect(resolveCorrelationId(req())).toMatch(UUID_RE);
    });

    it('generates a UUID when header is an empty string', () => {
      expect(resolveCorrelationId(req(''))).toMatch(UUID_RE);
    });
  });

  describe('invalid header generates a UUID', () => {
    it('generates a UUID for a value starting with a non-alphanumeric character', () => {
      expect(resolveCorrelationId(req('-invalid'))).toMatch(UUID_RE);
    });

    it('generates a UUID for a value containing a space', () => {
      expect(resolveCorrelationId(req('bad id'))).toMatch(UUID_RE);
    });

    it('generates a UUID for a value containing a control character', () => {
      expect(resolveCorrelationId(req('abc\x00def'))).toMatch(UUID_RE);
    });

    it('generates a UUID for a value containing a newline', () => {
      expect(resolveCorrelationId(req('abc\ndef'))).toMatch(UUID_RE);
    });

    it('generates a UUID for a value that is 129 characters long', () => {
      expect(resolveCorrelationId(req('a'.repeat(129)))).toMatch(UUID_RE);
    });

    it('generates a UUID for a comma-joined value (single header line)', () => {
      expect(resolveCorrelationId(req('id1,id2'))).toMatch(UUID_RE);
    });
  });

  describe('multiple header values generate a UUID', () => {
    it('generates a UUID when the header appears multiple times (array)', () => {
      expect(resolveCorrelationId(req(['id1', 'id2']))).toMatch(UUID_RE);
    });

    it('generates a UUID for an array with a single valid element', () => {
      // Express normalises duplicate headers into an array regardless of count.
      // We reject arrays unconditionally to avoid ambiguity.
      expect(resolveCorrelationId(req(['only-one']))).toMatch(UUID_RE);
    });
  });

  describe('generated IDs are unique per call', () => {
    it('produces distinct UUIDs on consecutive calls without an incoming header', () => {
      const id1 = resolveCorrelationId(req());
      const id2 = resolveCorrelationId(req());
      expect(id1).not.toBe(id2);
    });
  });
});

// ---------------------------------------------------------------------------
// RequestCorrelationMiddleware — class / integration tests
// ---------------------------------------------------------------------------

describe('RequestCorrelationMiddleware', () => {
  let middleware: RequestCorrelationMiddleware;

  beforeEach(() => {
    middleware = new RequestCorrelationMiddleware();
  });

  function buildExpressLike(headerValue?: string | string[]) {
    const headers: Record<string, string | string[] | undefined> =
      headerValue === undefined ? {} : { [CORRELATION_HEADER]: headerValue };

    const request = { headers, correlationId: undefined as string | undefined };
    const setHeader = jest.fn();
    const response = { setHeader };
    const next = jest.fn();

    return { request, response, next, setHeader };
  }

  it('stores a valid incoming ID on req.correlationId', () => {
    const { request, response, next } = buildExpressLike('my-request-01');
    middleware.use(request as never, response as never, next);
    expect(request.correlationId).toBe('my-request-01');
  });

  it('echoes the same ID in the X-Request-Id response header', () => {
    const { request, response, next, setHeader } = buildExpressLike('echo-me');
    middleware.use(request as never, response as never, next);
    expect(setHeader).toHaveBeenCalledWith(CORRELATION_HEADER, 'echo-me');
  });

  it('generates a UUID when no header is provided and stores it everywhere', () => {
    const { request, response, next, setHeader } = buildExpressLike();
    middleware.use(request as never, response as never, next);
    const id = request.correlationId!;
    expect(id).toMatch(UUID_RE);
    expect(setHeader).toHaveBeenCalledWith(CORRELATION_HEADER, id);
  });

  it('generates a UUID for an invalid ID and does not echo the original', () => {
    const { request, response, next, setHeader } = buildExpressLike('!!invalid!!');
    middleware.use(request as never, response as never, next);
    const id = request.correlationId!;
    expect(id).toMatch(UUID_RE);
    expect(setHeader).toHaveBeenCalledWith(CORRELATION_HEADER, id);
    expect(setHeader).not.toHaveBeenCalledWith(CORRELATION_HEADER, '!!invalid!!');
  });

  it('calls next()', () => {
    const { request, response, next } = buildExpressLike('call-next');
    middleware.use(request as never, response as never, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('makes the correlation ID available via getCorrelationId() inside the next() chain', (done) => {
    const { request, response } = buildExpressLike('als-check-01');

    const next = () => {
      try {
        expect(getCorrelationId()).toBe('als-check-01');
        done();
      } catch (err) {
        done(err);
      }
    };

    middleware.use(request as never, response as never, next);
  });

  it('response header and stored ID are identical for a generated UUID', (done) => {
    const setHeader = jest.fn();
    const request = { headers: {}, correlationId: undefined as string | undefined };
    const response = { setHeader };

    const next = () => {
      try {
        const fromAls = getCorrelationId();
        const fromReq = request.correlationId!;
        const fromHeader = setHeader.mock.calls[0][1] as string;
        expect(fromAls).toBe(fromReq);
        expect(fromAls).toBe(fromHeader);
        done();
      } catch (err) {
        done(err);
      }
    };

    middleware.use(request as never, response as never, next);
  });

  it('ALS context is isolated between independent middleware invocations', (done) => {
    let id1: string;
    let id2: string;
    let resolved = 0;

    const r1 = {
      headers: { [CORRELATION_HEADER]: 'req-one' },
      correlationId: undefined as string | undefined,
    };
    const r2 = {
      headers: { [CORRELATION_HEADER]: 'req-two' },
      correlationId: undefined as string | undefined,
    };
    const setHeader = jest.fn();

    const next1 = () => {
      id1 = getCorrelationId();
      resolved++;
      if (resolved === 2) {
        try {
          expect(id1).toBe('req-one');
          expect(id2).toBe('req-two');
          done();
        } catch (e) {
          done(e);
        }
      }
    };
    const next2 = () => {
      id2 = getCorrelationId();
      resolved++;
      if (resolved === 2) {
        try {
          expect(id1).toBe('req-one');
          expect(id2).toBe('req-two');
          done();
        } catch (e) {
          done(e);
        }
      }
    };

    middleware.use(r1 as never, { setHeader } as never, next1);
    middleware.use(r2 as never, { setHeader } as never, next2);
  });
});

// ---------------------------------------------------------------------------
// runWithCorrelationId — context store tests
// ---------------------------------------------------------------------------

describe('runWithCorrelationId', () => {
  it('provides the correlation ID inside the callback', () => {
    let captured: string | undefined;
    runWithCorrelationId('ctx-test-id', () => {
      captured = getCorrelationId();
    });
    expect(captured).toBe('ctx-test-id');
  });

  it('getCorrelationId() returns a UUID outside of any context', () => {
    // No runWithCorrelationId wrapping — ALS store is undefined.
    const id = getCorrelationId();
    expect(id).toMatch(UUID_RE);
  });
});
