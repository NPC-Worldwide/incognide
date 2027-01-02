import React from 'react';
import { createRequire } from 'module';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ModelManager, { API_PROVIDER_META } from '../../src/renderer/components/ModelManager';

// Mock lucide-react icons so tests do not need SVG support.
vi.mock('lucide-react', () => ({
  DownloadCloud: () => <span data-testid="download-cloud-icon" />,
  Trash2: () => <span data-testid="trash-icon" />,
  MessageSquare: () => <span data-testid="message-icon" />,
  Send: () => <span data-testid="send-icon" />,
  X: () => <span data-testid="x-icon" />,
  ChevronRight: () => <span data-testid="chevron-icon" />,
  RefreshCw: () => <span data-testid="refresh-icon" />,
  Plus: () => <span data-testid="plus-icon" />,
  Globe: () => <span data-testid="globe-icon" />,
  FileCode: () => <span data-testid="file-code-icon" />,
  AlertCircle: () => <span data-testid="alert-circle-icon" />,
}));

// Mock npcts components that ModelManager imports but does not render directly.
vi.mock('npcts', () => ({
  Card: ({ children, title }: any) => (
    <div data-testid="npcts-card">
      {title && <div>{title}</div>}
      {children}
    </div>
  ),
  Button: ({ children, onClick }: any) => <button onClick={onClick}>{children}</button>,
  Input: ({ value, onChange, placeholder }: any) => (
    <input value={value || ''} onChange={onChange} placeholder={placeholder} />
  ),
}));

describe('ModelManager custom provider', () => {
  let storedProviders: Record<string, any> = {};

  beforeEach(() => {
    storedProviders = {};
    vi.clearAllMocks();

    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [] } });

    // Simulate no detected provider keys in the environment. This is the
    // common case for local LLM endpoints that do not require an API key.
    api.detectProviderKeys = vi.fn().mockResolvedValue([]);

    // Stateful custom provider persistence mock.
    api.customProvidersRead = vi.fn(async () => ({ providers: storedProviders }));
    api.customProvidersWrite = vi.fn(async (providers: Record<string, any>) => {
      storedProviders = providers;
      return { success: true };
    });

    // Local provider status checks.
    api.checkOllamaStatus = vi.fn().mockResolvedValue({ installed: false, running: false });
    api.getLocalModelStatus = vi.fn().mockResolvedValue({ installed: false, running: false });
    api.scanLocalModels = vi.fn().mockResolvedValue({ models: [] });
    api.getLocalOllamaModels = vi.fn().mockResolvedValue({ models: [] });

    // Simulate fetching models from a custom OpenAI-compatible endpoint.
    api.getProviderModels = vi.fn(async ({ provider }: any) => {
      if (provider === 'myllm') {
        return {
          models: [
            { id: 'myllm-model-a', name: 'My LLM Model A', provider: 'myllm' },
            { id: 'myllm-model-b', name: 'My LLM Model B', provider: 'myllm' },
          ],
        };
      }
      return { models: [] };
    });

    // Ollama pull event subscriptions (return cleanup functions).
    api.onOllamaPullProgress = vi.fn(() => () => {});
    api.onOllamaPullComplete = vi.fn(() => () => {});
    api.onOllamaPullError = vi.fn(() => () => {});
  });

  it('discovers models for a configured API Route provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'api_route',
      api_url: 'https://global.api-route.com/v1',
      api_key_var: 'API_ROUTE_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'gpt-6.1-sol', name: 'gpt-6.1-sol', provider: 'api_route' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('API Route');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'api_route',
      baseUrl: 'https://global.api-route.com/v1',
      apiKeyVar: 'API_ROUTE_API_KEY',
    }));
    expect(await screen.findByText('gpt-6.1-sol')).toBeInTheDocument();
  });

  it('discovers models for a configured cheapaimodel provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'cheapaimodel',
      api_url: 'https://api.cheapaimodel.ai/v1',
      api_key_var: 'CHEAPAIMODEL_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'deepseek-v4-1-flash', name: 'deepseek-v4-1-flash', provider: 'cheapaimodel' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('cheapaimodel');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'cheapaimodel',
      baseUrl: 'https://api.cheapaimodel.ai/v1',
      apiKeyVar: 'CHEAPAIMODEL_API_KEY',
    }));
    expect(await screen.findByText('deepseek-v4-1-flash')).toBeInTheDocument();
  });

  it('discovers models for a configured Standard Compute provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'standardcompute',
      api_url: 'https://api.stdcmpt.com/v1',
      api_key_var: 'STANDARDCOMPUTE_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'StandardCompute', name: 'StandardCompute', provider: 'standardcompute' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('Standard Compute');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'standardcompute',
      baseUrl: 'https://api.stdcmpt.com/v1',
      apiKeyVar: 'STANDARDCOMPUTE_API_KEY',
    }));
    expect(await screen.findByText('StandardCompute')).toBeInTheDocument();
  });

  it('discovers models for a configured Runcrate provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'runcrate',
      api_url: 'https://api.runcrate.ai/v1',
      api_key_var: 'RUNCRATE_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'deepseek-ai/DeepSeek-V4.1-Flash', name: 'deepseek-ai/DeepSeek-V4.1-Flash', provider: 'runcrate' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('Runcrate');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'runcrate',
      baseUrl: 'https://api.runcrate.ai/v1',
      apiKeyVar: 'RUNCRATE_API_KEY',
    }));
    expect(await screen.findByText('deepseek-ai/DeepSeek-V4.1-Flash')).toBeInTheDocument();
  });

  it('discovers models for a configured Synap provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'synap',
      api_url: 'https://synap402.com/v1',
      api_key_var: 'SYNAP_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'synap-v1', name: 'synap-v1', provider: 'synap' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('Synap');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'synap',
      baseUrl: 'https://synap402.com/v1',
      apiKeyVar: 'SYNAP_API_KEY',
    }));
    expect(await screen.findByText('synap-v1')).toBeInTheDocument();
  });

  it('discovers models for a configured MartLLM provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'uberllm',
      api_url: 'https://api.martllm.com/v1',
      api_key_var: 'UBERLLM_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'deepseek/deepseek-v4-flash', name: 'deepseek/deepseek-v4-flash', provider: 'uberllm' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('MartLLM');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'uberllm',
      baseUrl: 'https://api.martllm.com/v1',
      apiKeyVar: 'UBERLLM_API_KEY',
    }));
    expect(await screen.findByText('deepseek/deepseek-v4-flash')).toBeInTheDocument();
  });

  it('discovers models for a configured onomeo provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'onomeo',
      api_url: 'https://onomeo.com/v1',
      api_key_var: 'ONOMEO_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash', provider: 'onomeo' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('onomeo');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'onomeo',
      baseUrl: 'https://onomeo.com/v1',
      apiKeyVar: 'ONOMEO_API_KEY',
    }));
    expect(await screen.findByText('deepseek-v4.1-flash')).toBeInTheDocument();
  });

  it('discovers models for a configured Impact Relay provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'impact_relay',
      api_url: 'https://api.impact-relay.com/v1',
      api_key_var: 'IMPACT_RELAY_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'deepseek-v4.1-flash-free', name: 'deepseek-v4.1-flash-free', provider: 'impact_relay' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('Impact Relay');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'impact_relay',
      baseUrl: 'https://api.impact-relay.com/v1',
      apiKeyVar: 'IMPACT_RELAY_API_KEY',
    }));
    expect(await screen.findByText('deepseek-v4.1-flash-free')).toBeInTheDocument();
  });

  it('discovers models for a configured Requesty provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'requesty',
      api_url: 'https://router.requesty.ai/v1',
      api_key_var: 'REQUESTY_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'openai/gpt-4o-mini', name: 'openai/gpt-4o-mini', provider: 'requesty' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('Requesty');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'requesty',
      baseUrl: 'https://router.requesty.ai/v1',
      apiKeyVar: 'REQUESTY_API_KEY',
    }));
    expect(await screen.findByText('openai/gpt-4o-mini')).toBeInTheDocument();
  });

  it('discovers models for a configured AIGROW provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'aigrow',
      api_url: 'https://aigrow.gg/v1',
      api_key_var: 'AIGROW_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'claude-haiku-5.5', name: 'claude-haiku-5.5', provider: 'aigrow' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('AIGROW');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'aigrow',
      baseUrl: 'https://aigrow.gg/v1',
      apiKeyVar: 'AIGROW_API_KEY',
    }));
    expect(await screen.findByText('claude-haiku-5.5')).toBeInTheDocument();
  });

  it('discovers models for a configured Atlara provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'atlara',
      api_url: 'https://api.atlara.ai/v1',
      api_key_var: 'ATLARA_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'DeepSeek-V4.1-Flash', name: 'DeepSeek-V4.1-Flash', provider: 'atlara' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('Atlara');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'atlara',
      baseUrl: 'https://api.atlara.ai/v1',
      apiKeyVar: 'ATLARA_API_KEY',
    }));
    expect(await screen.findByText('DeepSeek-V4.1-Flash')).toBeInTheDocument();
  });

  it('discovers models for a configured WorldRouter provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'worldrouter',
      api_url: 'https://inference-api.worldrouter.ai/v1',
      api_key_var: 'WORLDROUTER_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'claude-sonnet-5-5', name: 'claude-sonnet-5-5', provider: 'worldrouter' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('WorldRouter');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'worldrouter',
      baseUrl: 'https://inference-api.worldrouter.ai/v1',
      apiKeyVar: 'WORLDROUTER_API_KEY',
    }));
    expect(await screen.findByText('claude-sonnet-5-5')).toBeInTheDocument();
  });

  it('discovers models for a configured Straitly provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'straitly',
      api_url: 'https://api.straitly.ai/v1',
      api_key_var: 'STRAITLY_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'openai/gpt-4o-mini', name: 'openai/gpt-4o-mini', provider: 'straitly' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('Straitly');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'straitly',
      baseUrl: 'https://api.straitly.ai/v1',
      apiKeyVar: 'STRAITLY_API_KEY',
    }));
    expect(await screen.findByText('openai/gpt-4o-mini')).toBeInTheDocument();
  });

  it('discovers models for a configured bf16.ai provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'bf16',
      api_url: 'https://api.bf16.ai/v1',
      api_key_var: 'BF16_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      {
        id: 'deepseek/deepseek-v4.1-flash-uncensored',
        name: 'deepseek/deepseek-v4.1-flash-uncensored',
        provider: 'bf16',
      },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('bf16.ai');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'bf16',
      baseUrl: 'https://api.bf16.ai/v1',
      apiKeyVar: 'BF16_API_KEY',
    }));
    expect(await screen.findByText('deepseek/deepseek-v4.1-flash-uncensored')).toBeInTheDocument();
  });

  it('exposes bf16.ai metadata and registers detected BF16_API_KEY provider', async () => {
    expect(API_PROVIDER_META.bf16).toMatchObject({
      name: 'bf16.ai',
      docsUrl: 'https://bf16.ai/docs',
      defaultModel: 'deepseek/deepseek-v4.1-flash-uncensored',
    });

    const nodeRequire = createRequire(import.meta.url);
    const settings = nodeRequire('../../src/ipc/settings.js');
    const handlers: Record<string, (...args: any[]) => Promise<any>> = {};
    settings.register({
      ipcMain: {
        handle: (channel: string, fn: (...args: any[]) => Promise<any>) => {
          handlers[channel] = fn;
        },
        on: () => {},
        removeHandler: () => {},
      },
      log: () => {},
    });

    const knownProviders = await handlers['get-known-providers']();
    expect(knownProviders).toContainEqual({
      provider: 'bf16',
      envVar: 'BF16_API_KEY',
      baseUrl: 'https://api.bf16.ai/v1',
      displayName: 'bf16.ai',
    });

    const prevKey = process.env.BF16_API_KEY;
    process.env.BF16_API_KEY = 'bf16-test-key';
    let detected: any[] = [];
    try {
      detected = await handlers['detect-provider-keys']();
    } finally {
      if (prevKey === undefined) delete process.env.BF16_API_KEY;
      else process.env.BF16_API_KEY = prevKey;
    }

    const bf16Detected = detected.find((entry: any) => entry.provider === 'bf16');
    expect(bf16Detected).toEqual({
      provider: 'bf16',
      envVar: 'BF16_API_KEY',
      baseUrl: 'https://api.bf16.ai/v1',
      displayName: 'bf16.ai',
    });

    const api = window.api as any;
    api.detectProviderKeys = vi.fn().mockResolvedValue([bf16Detected]);
    api.getProviderModels = vi.fn().mockResolvedValue({
      models: [{ id: 'deepseek/deepseek-v4.1-flash-uncensored', name: 'deepseek/deepseek-v4.1-flash-uncensored', provider: 'bf16' }],
    });
    api.userModelsUpdate = vi.fn().mockResolvedValue({ success: true });

    const user = userEvent.setup();
    render(<ModelManager />);
    const bf16Label = await screen.findByText('bf16.ai');
    const bf16Row = bf16Label.parentElement!.parentElement!;
    expect(within(bf16Row).getByText('BF16_API_KEY')).toBeInTheDocument();

    await user.click(within(bf16Row).getByRole('button', { name: /Add to models\.yaml/i }));
    await waitFor(() => expect(api.userModelsUpdate).toHaveBeenCalledWith({
      providerName: 'bf16',
      models: ['deepseek/deepseek-v4.1-flash-uncensored'],
      options: {
        apiUrl: 'https://api.bf16.ai/v1',
        apiKeyVar: 'BF16_API_KEY',
      },
    }));
  });

  it('discovers models for a configured TrustedRouter provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'trustedrouter',
      api_url: 'https://api.trustedrouter.com/v1',
      api_key_var: 'TRUSTEDROUTER_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'deepseek/deepseek-v4-flash', name: 'deepseek/deepseek-v4-flash', provider: 'trustedrouter' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('TrustedRouter');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'trustedrouter',
      baseUrl: 'https://api.trustedrouter.com/v1',
      apiKeyVar: 'TRUSTEDROUTER_API_KEY',
    }));
    expect(await screen.findByText('deepseek/deepseek-v4-flash')).toBeInTheDocument();
  });

  it('discovers models for a configured Hopscotch provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'hopscotch',
      api_url: 'https://api.hopscotchlabs.ai/v1',
      api_key_var: 'HOPSCOTCH_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'z-ai/glm-5.3', name: 'z-ai/glm-5.3', provider: 'hopscotch' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('Hopscotch');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'hopscotch',
      baseUrl: 'https://api.hopscotchlabs.ai/v1',
      apiKeyVar: 'HOPSCOTCH_API_KEY',
    }));
    expect(await screen.findByText('z-ai/glm-5.3')).toBeInTheDocument();
  });

  it('exposes Hopscotch metadata and registers detected HOPSCOTCH_API_KEY provider', async () => {
    expect(API_PROVIDER_META.hopscotch).toMatchObject({
      name: 'Hopscotch',
      docsUrl: 'https://docs.hopscotchlabs.ai/integrations/overview',
      defaultModel: 'z-ai/glm-5.3',
    });

    const nodeRequire = createRequire(import.meta.url);
    const settings = nodeRequire('../../src/ipc/settings.js');
    const handlers: Record<string, (...args: any[]) => Promise<any>> = {};
    settings.register({
      ipcMain: {
        handle: (channel: string, fn: (...args: any[]) => Promise<any>) => {
          handlers[channel] = fn;
        },
        on: () => {},
        removeHandler: () => {},
      },
      log: () => {},
    });

    const knownProviders = await handlers['get-known-providers']();
    expect(knownProviders).toContainEqual({
      provider: 'hopscotch',
      envVar: 'HOPSCOTCH_API_KEY',
      baseUrl: 'https://api.hopscotchlabs.ai/v1',
      displayName: 'Hopscotch',
    });

    const prevKey = process.env.HOPSCOTCH_API_KEY;
    process.env.HOPSCOTCH_API_KEY = 'hopscotch-test-key';
    let detected: any[] = [];
    try {
      detected = await handlers['detect-provider-keys']();
    } finally {
      if (prevKey === undefined) delete process.env.HOPSCOTCH_API_KEY;
      else process.env.HOPSCOTCH_API_KEY = prevKey;
    }

    const hopscotchDetected = detected.find((entry: any) => entry.provider === 'hopscotch');
    expect(hopscotchDetected).toEqual({
      provider: 'hopscotch',
      envVar: 'HOPSCOTCH_API_KEY',
      baseUrl: 'https://api.hopscotchlabs.ai/v1',
      displayName: 'Hopscotch',
    });

    const api = window.api as any;
    api.detectProviderKeys = vi.fn().mockResolvedValue([hopscotchDetected]);
    api.getProviderModels = vi.fn().mockResolvedValue({
      models: [{ id: 'z-ai/glm-5.3', name: 'z-ai/glm-5.3', provider: 'hopscotch' }],
    });
    api.userModelsUpdate = vi.fn().mockResolvedValue({ success: true });

    const user = userEvent.setup();
    render(<ModelManager />);
    const hopscotchLabel = await screen.findByText('Hopscotch');
    const hopscotchRow = hopscotchLabel.parentElement!.parentElement!;
    expect(within(hopscotchRow).getByText('HOPSCOTCH_API_KEY')).toBeInTheDocument();

    await user.click(within(hopscotchRow).getByRole('button', { name: /Add to models\.yaml/i }));
    await waitFor(() => expect(api.userModelsUpdate).toHaveBeenCalledWith({
      providerName: 'hopscotch',
      models: ['z-ai/glm-5.3'],
      options: {
        apiUrl: 'https://api.hopscotchlabs.ai/v1',
        apiKeyVar: 'HOPSCOTCH_API_KEY',
      },
    }));
  });

  it('exposes Infer metadata and registers detected INFER_API_KEY provider', async () => {
    expect(API_PROVIDER_META.infer).toMatchObject({
      name: 'Infer',
      docsUrl: 'https://infer.flow7.org/docs',
      defaultModel: 'infer/gpt-6.2-sol:low-cost',
    });

    const nodeRequire = createRequire(import.meta.url);
    const settings = nodeRequire('../../src/ipc/settings.js');
    const handlers: Record<string, (...args: any[]) => Promise<any>> = {};
    settings.register({
      ipcMain: {
        handle: (channel: string, fn: (...args: any[]) => Promise<any>) => {
          handlers[channel] = fn;
        },
        on: () => {},
        removeHandler: () => {},
      },
      log: () => {},
    });

    const expected = {
      provider: 'infer',
      envVar: 'INFER_API_KEY',
      baseUrl: 'https://infer.flow7.org/v1',
      displayName: 'Infer',
    };
    const knownProviders = await handlers['get-known-providers']();
    expect(knownProviders).toContainEqual(expected);

    const prevKey = process.env.INFER_API_KEY;
    process.env.INFER_API_KEY = 'infer-test-key';
    let detected: any[] = [];
    try {
      detected = await handlers['detect-provider-keys']();
    } finally {
      if (prevKey === undefined) delete process.env.INFER_API_KEY;
      else process.env.INFER_API_KEY = prevKey;
    }

    const inferDetected = detected.find((entry: any) => entry.provider === 'infer');
    expect(inferDetected).toEqual(expected);

    const api = window.api as any;
    api.detectProviderKeys = vi.fn().mockResolvedValue([inferDetected]);
    api.getProviderModels = vi.fn().mockResolvedValue({
      models: [{ id: 'infer/gpt-6.2-sol:low-cost', name: 'infer/gpt-6.2-sol:low-cost', provider: 'infer' }],
    });
    api.userModelsUpdate = vi.fn().mockResolvedValue({ success: true });

    const user = userEvent.setup();
    render(<ModelManager />);
    const inferLabel = await screen.findByText('Infer');
    const inferRow = inferLabel.parentElement!.parentElement!;
    expect(within(inferRow).getByText('INFER_API_KEY')).toBeInTheDocument();

    await user.click(within(inferRow).getByRole('button', { name: /Add to models\.yaml/i }));
    await waitFor(() => expect(api.userModelsUpdate).toHaveBeenCalledWith({
      providerName: 'infer',
      models: ['infer/gpt-6.2-sol:low-cost'],
      options: {
        apiUrl: 'https://infer.flow7.org/v1',
        apiKeyVar: 'INFER_API_KEY',
      },
    }));
  });

  it('detects an Infron key and saves model IDs with the API URL and key variable', async () => {
    const settings = createRequire(import.meta.url)('../../src/ipc/settings.js');
    const handlers: Record<string, () => Promise<any>> = {};
    settings.register({
      ipcMain: {
        handle: (channel: string, fn: () => Promise<any>) => { handlers[channel] = fn; },
        on: () => {}, removeHandler: () => {},
      },
      log: () => {},
    });
    const expected = {
      provider: 'infron', envVar: 'INFRON_API_KEY',
      baseUrl: 'https://llm.onerouter.pro/v1', displayName: 'Infron',
    };
    expect(await handlers['get-known-providers']()).toContainEqual(expected);
    vi.stubEnv('INFRON_API_KEY', 'infron-test-key');
    try {
      expect(await handlers['detect-provider-keys']()).toContainEqual(expected);
    } finally {
      vi.unstubAllEnvs();
    }

    const api = window.api as any;
    api.detectProviderKeys = vi.fn().mockResolvedValue([expected]);
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [{ id: 'openai/gpt-4o-mini' }] });
    api.userModelsUpdate = vi.fn().mockResolvedValue({ success: true });
    const user = userEvent.setup();
    render(<ModelManager />);
    const row = (await screen.findByText('Infron')).parentElement!.parentElement!;
    await user.click(within(row).getByRole('button', { name: /Add to models\.yaml/i }));
    await waitFor(() => expect(api.userModelsUpdate).toHaveBeenCalledWith({
      providerName: 'infron', models: ['openai/gpt-4o-mini'],
      options: { apiUrl: expected.baseUrl, apiKeyVar: expected.envVar },
    }));
  });

  it('defaults to the Infron API for a saved provider without api_url', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{ name: 'infron' }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [] });
    const user = userEvent.setup();
    render(<ModelManager />);
    await user.click((await screen.findByText('Infron')).closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'infron', baseUrl: 'https://llm.onerouter.pro/v1', apiKeyVar: 'INFRON_API_KEY',
    }));
  });

  it('discovers models for a configured Nodecode provider', async () => {
    const api = window.api as any;
    api.userModelsLoad = vi.fn().mockResolvedValue({ config: { providers: [{
      name: 'nodecode',
      api_url: 'https://api.nodecode.ai/v1',
      api_key_var: 'NODECODE_API_KEY',
    }] } });
    api.getProviderModels = vi.fn().mockResolvedValue({ models: [
      { id: 'nodecode-cyber-v1', name: 'nodecode-cyber-v1', provider: 'nodecode' },
    ] });
    const user = userEvent.setup();
    render(<ModelManager />);
    const label = await screen.findByText('Nodecode');
    await user.click(label.closest('button')!);
    await waitFor(() => expect(api.getProviderModels).toHaveBeenCalledWith({
      provider: 'nodecode',
      baseUrl: 'https://api.nodecode.ai/v1',
      apiKeyVar: 'NODECODE_API_KEY',
    }));
    expect(await screen.findByText('nodecode-cyber-v1')).toBeInTheDocument();
  });

  it('shows a custom provider added without an API key', async () => {
    const user = userEvent.setup();
    render(<ModelManager />);

    // Wait for the component to finish initial async loads.
    await waitFor(() => screen.getByText('All Providers'));

    // Open the add-provider form.
    const addButton = screen.getByText('Add Provider');
    await user.click(addButton);

    // Fill in the form, leaving the API key env var empty.
    const inputs = screen.getAllByRole('textbox');
    const nameInput = inputs.find((el) => el.getAttribute('placeholder')?.includes('myllm'));
    const urlInput = inputs.find((el) => el.getAttribute('placeholder')?.includes('api.example.com'));
    expect(nameInput).toBeDefined();
    expect(urlInput).toBeDefined();

    await user.clear(nameInput!);
    await user.type(nameInput!, 'myllm');
    await user.clear(urlInput!);
    await user.type(urlInput!, 'http://127.0.0.1:8123/v1');

    const saveButton = screen.getByText('Save', { selector: 'button' });
    await user.click(saveButton);

    // The custom provider should appear in the list even though no API key
    // environment variable is set.
    await waitFor(() => {
      expect(screen.getByText('Myllm')).toBeInTheDocument();
    });

    // It should be labelled as custom.
    expect(screen.getByText('custom')).toBeInTheDocument();
  });

  it('fetches models for a custom provider when expanded', async () => {
    const user = userEvent.setup();

    // Pre-seed a custom provider without an API key before rendering.
    storedProviders = {
      myllm: { base_url: 'http://127.0.0.1:8123/v1', api_key_var: '' },
    };

    render(<ModelManager />);

    await waitFor(() => screen.getByText('All Providers'));

    // Wait for the custom provider to appear.
    const providerButton = await waitFor(() => {
      const el = screen.getByText('Myllm');
      return el.closest('button');
    });
    expect(providerButton).toBeInTheDocument();

    // Expand the provider row.
    await user.click(providerButton!);

    // Refresh models.
    const refreshButton = await waitFor(() => screen.getByText('Refresh'));
    await user.click(refreshButton);

    // The mocked getProviderModels should have been called with the custom URL.
    await waitFor(() => {
      expect(window.api.getProviderModels).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'myllm',
          baseUrl: 'http://127.0.0.1:8123/v1',
          apiKeyVar: '',
        })
      );
    });

    // Models should appear (names come from the mocked getProviderModels response).
    await waitFor(() => {
      expect(screen.getByText('My LLM Model A')).toBeInTheDocument();
    });
  });
});
