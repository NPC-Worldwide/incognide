// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import { createRequire } from 'module';
import { fetchProviderModels } from '../../src/ipc/chat';

describe('fetchProviderModels with local OpenAI-style mock server', () => {
  let server: http.Server;
  let baseUrl: string;
  let lastRequest: { url?: string; headers?: http.IncomingHttpHeaders } | null = null;

  beforeAll(() => {
    return new Promise<void>((resolve) => {
      server = http.createServer((req, res) => {
        lastRequest = { url: req.url, headers: req.headers };

        if (req.url === '/v1/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            object: 'list',
            data: [
              { id: 'spoof-llama-3.1-8b', object: 'model', created: 1234567890, owned_by: 'local' },
              { id: 'spoof-qwen-2.5-7b', object: 'model', created: 1234567890, owned_by: 'local' },
            ],
          }));
          return;
        }

        if (req.url === '/v1/authed/models') {
          if (req.headers.authorization !== 'Bearer super-secret-key') {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Unauthorized' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            object: 'list',
            data: [
              { id: 'authed-model-1', object: 'model' },
            ],
          }));
          return;
        }

        if (req.url === '/v1/trustedrouter/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            object: 'list',
            data: [
              { id: 'deepseek/deepseek-v4-flash', name: 'DeepSeek: DeepSeek V4 Flash 0423', trustedrouter: { supports_chat: true } },
              { id: 'mistralai/mistral-embed', name: 'mistral-embed-2312', trustedrouter: { supports_chat: false, supports_embeddings: true } },
              { id: 'z-ai/glm-5.4', name: 'Z.ai: GLM 5.4', trustedrouter: { supports_chat: true } },
            ],
          }));
          return;
        }

        if (req.url === '/nodecode/v1/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            object: 'list',
            data: [
              { id: 'nodecode-cyber-v1', object: 'model', name: 'Cyber v1 (security model)', kind: 'chat' },
              { id: 'nodecode-decide-v1', object: 'model', name: 'Decide v1 (classifier model)', kind: 'chat' },
              { id: 'nodecode-image-v1', object: 'model', name: 'Image v1 (image model)', kind: 'image' },
            ],
          }));
          return;
        }

        if (req.url === '/infer/v1/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            object: 'list',
            data: [
              { id: 'infer/gpt-6.2-sol:low-cost', object: 'model', owned_by: 'infer', relay: { kind: 'chat' } },
              { id: 'infer/claude-opus-5-5:low-cost', object: 'model', owned_by: 'infer', relay: { kind: 'chat' } },
              { id: 'infer/example-image:official', object: 'model', owned_by: 'infer', relay: { kind: 'image_generation' } },
              { id: 'infer/example-video:low-cost', object: 'model', owned_by: 'infer', relay: { kind: 'video_generation' } },
            ],
          }));
          return;
        }

        res.writeHead(404);
        res.end('Not found');
      });

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}/v1`;
        }
        resolve();
      });
    });
  });

  afterAll(() => {
    return new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  });

  beforeEach(() => {
    lastRequest = null;
  });

  it('fetches spoofed models from a custom base URL without an API key', async () => {
    const result = await fetchProviderModels({
      provider: 'myllm',
      baseUrl,
      apiKeyVar: '',
    });

    expect(result.error).toBeUndefined();
    expect(result.models).toHaveLength(2);
    expect(result.models![0].id).toBe('spoof-llama-3.1-8b');
    expect(result.models![1].id).toBe('spoof-qwen-2.5-7b');
    expect(result.models![0].provider).toBe('myllm');

    expect(lastRequest?.url).toBe('/v1/models');
    expect(lastRequest?.headers?.authorization).toBeUndefined();
    expect(lastRequest?.headers?.['x-title']).toBeUndefined();
  });

  it('sends the API key when apiKeyVar is set and resolved from env', async () => {
    process.env.MYLLM_API_KEY = 'super-secret-key';
    const authedBaseUrl = baseUrl.replace('/v1', '/v1/authed');

    const result = await fetchProviderModels({
      provider: 'myllm',
      baseUrl: authedBaseUrl,
      apiKeyVar: 'MYLLM_API_KEY',
    });

    delete process.env.MYLLM_API_KEY;

    expect(result.error).toBeUndefined();
    expect(result.models).toHaveLength(1);
    expect(result.models![0].id).toBe('authed-model-1');
    expect(lastRequest?.headers?.authorization).toBe('Bearer super-secret-key');
  });

  it('keeps only TrustedRouter chat models and names them by id', async () => {
    const result = await fetchProviderModels({
      provider: 'trustedrouter',
      baseUrl: `${baseUrl}/trustedrouter`,
      apiKeyVar: '',
    });

    expect(result.error).toBeUndefined();
    expect(result.models).toEqual([
      { id: 'deepseek/deepseek-v4-flash', name: 'deepseek/deepseek-v4-flash', provider: 'trustedrouter' },
      { id: 'z-ai/glm-5.4', name: 'z-ai/glm-5.4', provider: 'trustedrouter' },
    ]);
    expect(lastRequest?.headers?.['x-title']).toBe('Incognide');
  });

  it('discovers Infron chat IDs from the public catalog without sending a key', async () => {
    const chat = {
      id: 'openai/gpt-4o-mini', name: 'GPT-4o mini', category_type: 'LLM',
      deprecated: false, is_display_only: false, supported_endpoint_types: ['openai'],
      input_modalities: ['Text', 'image'], output_modalities: ['text'],
    };
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [
      chat, chat, null, { ...chat, id: '' },
      { ...chat, id: 'display', is_display_only: true },
      { ...chat, id: 'retired', deprecated: true },
      { ...chat, id: 'embed', category_type: 'Embedding' },
      { ...chat, id: 'no-input', input_modalities: [] },
      { ...chat, id: 'image', output_modalities: ['image'] },
      { ...chat, id: 'google/gemini-2.5-flash-image' },
      { ...chat, id: 'other', supported_endpoint_types: ['responses'] },
    ] }));
    // chat.js imports node-fetch through CommonJS. Restore both cache entries
    // before yielding to the event loop, and keep the mock local to this test.
    const load = createRequire(import.meta.url);
    const entry = load.resolve('../../src/ipc/chat.js');
    const nodeFetch = load.cache[load.resolve('node-fetch')]!;
    const original = nodeFetch.exports;
    const cached = load.cache[entry];
    const discover = (() => {
      try {
        nodeFetch.exports = request;
        delete load.cache[entry];
        return load(entry).fetchProviderModels;
      } finally {
        nodeFetch.exports = original;
        if (cached) load.cache[entry] = cached;
        else delete load.cache[entry];
      }
    })();
    vi.stubEnv('INFRON_API_KEY', 'infron-test-key');
    try {
      const result = await discover({
        provider: 'Infron', baseUrl: 'https://llm.onerouter.pro/v1/', apiKeyVar: 'INFRON_API_KEY',
      });
      expect(request).toHaveBeenCalledOnce();
      const [url, init] = request.mock.calls[0];
      expect(url).toBe('https://llm.onerouter.pro/v1/models');
      expect(new Headers(init?.headers).has('authorization')).toBe(false);
      expect(result.models).toEqual([{ id: chat.id, name: chat.id, provider: 'infron' }]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps a custom Infron proxy on the authenticated OpenAI-compatible path', async () => {
    vi.stubEnv('TEST_PROXY_KEY', 'super-secret-key');
    try {
      const result = await fetchProviderModels({
        provider: 'infron', baseUrl: baseUrl.replace('/v1', '/v1/authed'), apiKeyVar: 'TEST_PROXY_KEY',
      });
      expect(result.models.map((m) => m.id)).toEqual(['authed-model-1']);
      expect(lastRequest?.headers?.authorization).toBe('Bearer super-secret-key');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps only the Nodecode chat model and names it by id', async () => {
    const result = await fetchProviderModels({
      provider: 'nodecode',
      baseUrl: baseUrl.replace('/v1', '/nodecode/v1'),
      apiKeyVar: '',
    });

    expect(result.error).toBeUndefined();
    expect(result.models).toEqual([
      { id: 'nodecode-cyber-v1', name: 'nodecode-cyber-v1', provider: 'nodecode' },
    ]);
  });

  it('leaves Infer image and video generation models out of the chat list', async () => {
    const inferBaseUrl = baseUrl.replace('/v1', '/infer/v1');

    const result = await fetchProviderModels({
      provider: 'infer',
      baseUrl: inferBaseUrl,
      apiKeyVar: '',
    });

    expect(result.error).toBeUndefined();
    expect(result.models!.map((m) => m.id)).toEqual([
      'infer/gpt-6.2-sol:low-cost',
      'infer/claude-opus-5-5:low-cost',
    ]);
    expect(result.models![0].provider).toBe('infer');
  });

  it('keeps every model for other providers on the same endpoint', async () => {
    const result = await fetchProviderModels({
      provider: 'myllm',
      baseUrl: baseUrl.replace('/v1', '/infer/v1'),
      apiKeyVar: '',
    });

    expect(result.models).toHaveLength(4);
  });

  it('returns an error when the custom endpoint rejects the request', async () => {
    const badBaseUrl = baseUrl.replace('/v1', '/v1/missing');

    const result = await fetchProviderModels({
      provider: 'badllm',
      baseUrl: badBaseUrl,
      apiKeyVar: '',
    });

    expect(result.models).toHaveLength(0);
    expect(result.error).toContain('404');
  });
});
