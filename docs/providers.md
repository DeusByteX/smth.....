# Omni-Code — Provider Registry (`apps/desktop/src/shared/registry.json`)

Single data file powering the searchable, filterable Provider Picker and the Custom Provider Auto-Detect Wizard.
Every preset currently shows `verified: null` (rendered with an **`unverified`** badge in the UI) until its official vendor docs are checked and dated directly.

> **Security:** API keys are stored exclusively via Electron `safeStorage` (Windows DPAPI). Secrets never appear in `registry.json`, `settings.json`, SQLite plaintext, logs, or exports.

## Presets (50 entries)

| ID | Name | Category | Protocol | Auth Style | Free Tier | Base URL | Verified | Locked Model Hint |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `openai` | OpenAI | Cloud | `openai` | `bearer` | No | `https://api.openai.com/v1` | unverified | HTTP 403/404 on unavailable models |
| `anthropic` | Anthropic | Cloud | `anthropic` | `x-api-key` | No | `https://api.anthropic.com/v1` | unverified | HTTP 400/402 on billing errors |
| `gemini` | Google Gemini (AI Studio) | Cloud | `openai` | `bearer` | Yes | `https://generativelanguage.googleapis.com/v1beta/openai` | unverified | Free tier rate-limited; some previews need billing |
| `vertex` | Google Vertex AI | Enterprise | `gemini` | `bearer` | No | `https://us-central1-aiplatform.googleapis.com/v1` | unverified | GCP billing & IAM required |
| `azure-openai` | Azure OpenAI | Enterprise | `azure` | `api-key` | No | `https://YOUR-RESOURCE.openai.azure.com/openai` | unverified | Only deployed models accessible |
| `bedrock` | AWS Bedrock | Enterprise | `bedrock` | `sigv4` | No | `https://bedrock-runtime.us-east-1.amazonaws.com` | unverified | Must be enabled in AWS console |
| `openrouter` | OpenRouter | Aggregator | `openai` | `bearer` | Yes | `https://openrouter.ai/api/v1` | unverified | `pricing=0` or `:free` suffix |
| `nvidia` | NVIDIA NIM | Cloud | `openai` | `bearer` | Yes | `https://integrate.api.nvidia.com/v1` | unverified | HTTP 403/404 |
| `groq` | Groq | Cloud | `openai` | `bearer` | Yes | `https://api.groq.com/openai/v1` | unverified | 429 is rate-limited, not locked |
| `together` | Together AI | Aggregator | `openai` | `bearer` | Yes | `https://api.together.xyz/v1` | unverified | Check `/models` pricing metadata |
| `fireworks` | Fireworks AI | Cloud | `openai` | `bearer` | No | `https://api.fireworks.ai/inference/v1` | unverified | Requires credits |
| `deepseek` | DeepSeek | Cloud | `openai` | `bearer` | No | `https://api.deepseek.com/v1` | unverified | HTTP 402 on insufficient balance |
| `mistral` | Mistral | Cloud | `openai` | `bearer` | Yes | `https://api.mistral.ai/v1` | unverified | Free tier rate-limited |
| `codestral` | Codestral | Cloud | `openai` | `bearer` | Yes | `https://codestral.mistral.ai/v1` | unverified | Dedicated Codestral key |
| `cohere` | Cohere | Cloud | `openai` | `bearer` | Yes | `https://api.cohere.ai/compatibility/v1` | unverified | Trial keys rate-limited |
| `perplexity` | Perplexity | Cloud | `openai` | `bearer` | No | `https://api.perplexity.ai` | unverified | Requires funded billing |
| `xai` | xAI | Cloud | `openai` | `bearer` | No | `https://api.x.ai/v1` | unverified | Requires API credits |
| `cerebras` | Cerebras | Cloud | `openai` | `bearer` | Yes | `https://api.cerebras.ai/v1` | unverified | Free tier rate-limited |
| `sambanova` | SambaNova | Cloud | `openai` | `bearer` | Yes | `https://api.sambanova.ai/v1` | unverified | Free tier rate-limited |
| `huggingface` | Hugging Face Inference Providers | Aggregator | `openai` | `bearer` | Yes | `https://router.huggingface.co/v1` | unverified | Monthly free allowance |
| `github-models` | GitHub Models | Cloud | `openai` | `bearer` | Yes | `https://models.inference.ai.azure.com` | unverified | GitHub PAT free tier |
| `deepinfra` | DeepInfra | Aggregator | `openai` | `bearer` | No | `https://api.deepinfra.com/v1/openai` | unverified | Pay-per-token |
| `hyperbolic` | Hyperbolic | Aggregator | `openai` | `bearer` | Yes | `https://api.hyperbolic.xyz/v1` | unverified | Trial credits |
| `novita` | Novita AI | Aggregator | `openai` | `bearer` | No | `https://api.novita.ai/v3/openai` | unverified | Requires funded balance |
| `siliconflow` | SiliconFlow | Regional | `openai` | `bearer` | Yes | `https://api.siliconflow.com/v1` | unverified | Some open models free |
| `nebius` | Nebius AI Studio | Cloud | `openai` | `bearer` | No | `https://api.studio.nebius.ai/v1` | unverified | Requires API credits |
| `moonshot` | Moonshot (Kimi) | Regional | `openai` | `bearer` | No | `https://api.moonshot.ai/v1` | unverified | Requires credits |
| `qwen-intl` | Alibaba Qwen (Intl) | Regional | `openai` | `bearer` | Yes | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` | unverified | Intl DashScope |
| `qwen-cn` | Alibaba Qwen (China) | Regional | `openai` | `bearer` | Yes | `https://dashscope.aliyuncs.com/compatible-mode/v1` | unverified | Mainland DashScope |
| `zhipu` | Zhipu (GLM) | Regional | `openai` | `bearer` | Yes | `https://open.bigmodel.cn/api/paas/v4` | unverified | Flash models often free |
| `minimax` | MiniMax | Regional | `openai` | `bearer` | No | `https://api.minimax.chat/v1` | unverified | Requires funded account |
| `baichuan` | Baichuan | Regional | `openai` | `bearer` | No | `https://api.baichuan-ai.com/v1` | unverified | Requires credits |
| `stepfun` | StepFun | Regional | `openai` | `bearer` | No | `https://api.stepfun.com/v1` | unverified | Requires credits |
| `01ai` | 01.AI (Yi) | Regional | `openai` | `bearer` | No | `https://api.lingyiwanwu.com/v1` | unverified | Requires balance |
| `cloudflare-workers-ai` | Cloudflare Workers AI | Cloud | `openai` | `bearer` | Yes | `https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1` | unverified | Replace `YOUR_ACCOUNT_ID` |
| `vercel-ai-gateway` | Vercel AI Gateway | Aggregator | `openai` | `bearer` | No | `https://ai-gateway.vercel.sh/v1` | unverified | Not available |
| `portkey` | Portkey | Aggregator | `openai` | `bearer` | Yes | `https://api.portkey.ai/v1` | unverified | Upstream gateway |
| `helicone` | Helicone | Aggregator | `openai` | `bearer` | Yes | `https://ai-gateway.helicone.ai/v1` | unverified | Upstream gateway |
| `litellm` | LiteLLM Proxy | Aggregator | `openai` | `bearer` | Yes | `http://127.0.0.1:4000/v1` | unverified | Upstream proxy |
| `ollama` | Ollama | Local | `ollama` | `none` | Yes | `http://127.0.0.1:11434/v1` | unverified | Local only |
| `lmstudio` | LM Studio | Local | `openai` | `none` | Yes | `http://127.0.0.1:1234/v1` | unverified | Local only |
| `llamacpp` | llama.cpp Server | Local | `openai` | `none` | Yes | `http://127.0.0.1:8080/v1` | unverified | Local only |
| `vllm` | vLLM | Local | `openai` | `none` | Yes | `http://127.0.0.1:8000/v1` | unverified | Local only |
| `jan` | Jan | Local | `openai` | `none` | Yes | `http://127.0.0.1:1337/v1` | unverified | Local only |
| `localai` | LocalAI | Local | `openai` | `none` | Yes | `http://127.0.0.1:8080/v1` | unverified | Local only |
| `text-generation-webui` | text-generation-webui | Local | `openai` | `none` | Yes | `http://127.0.0.1:5000/v1` | unverified | Local only |
| `koboldcpp` | KoboldCpp | Local | `openai` | `none` | Yes | `http://127.0.0.1:5001/v1` | unverified | Local only |
| `custom-openai` | Custom OpenAI-compatible | Cloud | `openai` | `bearer` | No | `http://127.0.0.1:8080/v1` | unverified | Depends on provider |
| `custom-anthropic` | Custom Anthropic-compatible | Cloud | `anthropic` | `x-api-key` | No | `http://127.0.0.1:8080/v1` | unverified | Depends on provider |
| `custom-gemini` | Custom Gemini-compatible | Cloud | `gemini` | `query` | No | `https://generativelanguage.googleapis.com/v1beta` | unverified | Depends on provider |

## Phases
- **(a) Registry & Preset Picker:** Active. Search, category/local/free-tier filters, recently used, JSON preset import, "Check preset URLs".
- **(b) Custom Provider Auto-Detect Wizard:** Active. URL normalization, curl/JSON snippet parsing, OpenAI/Anthropic/Gemini/Ollama probing, auth-style detection, plain-language diagnosis + single suggested fix + collapsible Details + Advanced manual override.
- **(c) Model fetch, select, select all, sync:** Queued next after approval.
- **(d) Plan-aware classification, probe & runtime safety net:** Queued after (c).
