/*--------------------------------------------------------------------------------------
 *  Copyright 2026 The A-Tech Corporation PTY LTD. All rights reserved.
 *  Licensed under the Apache License, Version 2.0. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

import { InternalToolInfo } from './prompt/prompts.js'
import { ToolName, ToolParamName } from './toolsServiceTypes.js'
import { ChatMode, GlobalSettings, ModelSelection, ModelSelectionOptions, OverridesOfModel, ProviderName, RefreshableProviderName, SettingsOfProvider } from './voidSettingsTypes.js'


export const errorDetails = (fullError: Error | null): string | null => {
	if (fullError === null) {
		return null
	}
	else if (typeof fullError === 'object') {
		if (Object.keys(fullError).length === 0) return null
		return JSON.stringify(fullError, null, 2)
	}
	else if (typeof fullError === 'string') {
		return null
	}
	return null
}

export const getErrorMessage: (error: unknown) => string = (error) => {
	if (error instanceof Error) return `${error.name}: ${error.message}`
	return error + ''
}



export type AnthropicLLMChatMessage = {
	role: 'assistant',
	content: string | (AnthropicReasoning | { type: 'text'; text: string }
		| { type: 'tool_use'; name: string; input: Record<string, any>; id: string; signature?: string; }
	)[];
} | {
	role: 'user',
	content: string | (
		{ type: 'text'; text: string; } | { type: 'tool_result'; tool_use_id: string; content: string; name?: string; }
	)[]
}
export type OpenAILLMChatMessage = {
	role: 'system' | 'user' | 'developer';
	content: string;
} | {
	role: 'assistant',
	content: string | (AnthropicReasoning | { type: 'text'; text: string })[];
	tool_calls?: { type: 'function'; id: string; function: { name: string; arguments: string; thought_signature?: string; } }[];
	reasoning?: string;
	thought_signature?: string;
} | {
	role: 'tool',
	content: string;
	tool_call_id: string;
	name?: string;
}

export type GeminiLLMChatMessage = {
	role: 'model'
	parts: (
		| { text: string; thought?: boolean; }
		| { functionCall: { id: string; name: ToolName, args: Record<string, unknown>, thought_signature?: string; } }
	)[];
} | {
	role: 'user';
	parts: (
		| { text: string; }
		| { functionResponse: { id: string; name: ToolName, response: { output: string } } }
	)[];
}

export type LLMChatMessage = AnthropicLLMChatMessage | OpenAILLMChatMessage | GeminiLLMChatMessage



export type LLMFIMMessage = {
	prefix: string;
	suffix: string;
	stopTokens: string[];
}


export type RawToolParamsObj = {
	[paramName in ToolParamName<ToolName>]?: string;
}
export type RawToolCallObj = {
	name: ToolName;
	rawParams: RawToolParamsObj;
	doneParams: ToolParamName<ToolName>[];
	id: string;
	isDone: boolean;
	thought_signature?: string;
};

export type AnthropicReasoning = ({ type: 'thinking'; thinking: any; signature: string; } | { type: 'redacted_thinking', data: any })

export type OnText = (p: { fullText: string; fullReasoning: string; textDelta?: string; reasoningDelta?: string; toolCalls?: RawToolCallObj[]; _rawTextBeforeStripping?: string }) => void
export type OnFinalMessage = (p: { fullText: string; fullReasoning: string; toolCalls?: RawToolCallObj[]; anthropicReasoning: AnthropicReasoning[] | null; usage?: { promptTokens: number; completionTokens: number; cachedTokens?: number; }; stopReason?: string }) => void // id is tool_use_id
export type OnError = (p: { message: string; fullError: Error | null }) => void
export type OnAbort = () => void
export type AbortRef = { current: (() => void) | null }


export type CanonicalStopReason =
	| 'end_turn'      // OpenAI 'stop', Anthropic 'end_turn', Gemini 'STOP'
	| 'max_tokens'    // OpenAI 'length', Anthropic 'max_tokens', Gemini 'MAX_TOKENS'
	| 'tool_use'      // OpenAI 'tool_calls'/'function_call', Anthropic 'tool_use'
	| 'stop_sequence'
	| 'content_filter'// OpenAI 'content_filter', Gemini 'SAFETY'/'RECITATION', Anthropic 'refusal'
	| 'paused'        // Anthropic 'pause_turn'
	| 'other'         // known but unmapped
	| 'unknown'       // undefined / empty

export const normalizeStopReason = (raw: string | undefined): CanonicalStopReason => {
	if (!raw) return 'unknown'
	const r = raw.trim().toLowerCase()
	if (!r) return 'unknown'
	if (r === 'length' || r === 'max_tokens' || r === 'max output tokens' || r === 'maximum_tokens' || r === 'maxtokens') return 'max_tokens'
	if (r === 'tool_calls' || r === 'tool_use' || r === 'tool_call' || r === 'function_call') return 'tool_use'
	if (r === 'stop' || r === 'end_turn') return 'end_turn'
	if (r === 'stop_sequence') return 'stop_sequence'
	if (r === 'content_filter' || r === 'safety' || r === 'recitation' || r === 'refusal') return 'content_filter'
	if (r === 'pause_turn' || r === 'paused') return 'paused'
	return 'other'
}


// service types
type SendLLMType = {
	messagesType: 'chatMessages';
	messages: LLMChatMessage[]; // the type of raw chat messages that we send to Anthropic, OAI, etc
	separateSystemMessage: string | undefined;
	chatMode: ChatMode | null;
} | {
	messagesType: 'FIMMessage';
	messages: LLMFIMMessage;
	separateSystemMessage?: undefined;
	chatMode?: undefined;
}
export type ServiceSendLLMMessageParams = {
	onText: OnText;
	onFinalMessage: OnFinalMessage;
	onError: OnError;
	logging: { loggingName: string, loggingExtras?: { [k: string]: any } };
	modelSelection: ModelSelection | null;
	modelSelectionOptions: ModelSelectionOptions | undefined;
	overridesOfModel: OverridesOfModel | undefined;
	onAbort: OnAbort;
	// Optional allowlist restricting which tool names the model is offered this
	// turn. When set, the per-provider impl filters native tool defs and
	// chat_systemMessage filters text tool descriptions to only these names.
	// Undefined = no restriction (full chatMode tool set). Used by SubagentService.
	allowedTools?: string[];
	// If true, connected external tools (MCP/Composio/ACP) are offered in
	// addition to the allowedTools builtin allowlist (they bypass the name
	// filter). Used by SubagentService when a subagent opts into external tools.
	allowExternalTools?: boolean;
} & SendLLMType;

// params to the true sendLLMMessage function
export type SendLLMMessageParams = {
	onText: OnText;
	onFinalMessage: OnFinalMessage;
	onError: OnError;
	logging: { loggingName: string, loggingExtras?: { [k: string]: any } };
	abortRef: AbortRef;

	modelSelection: ModelSelection;
	modelSelectionOptions: ModelSelectionOptions | undefined;
	overridesOfModel: OverridesOfModel | undefined;

	settingsOfProvider: SettingsOfProvider;
	globalSettings: GlobalSettings;
	mcpTools: InternalToolInfo[] | undefined;
	composioTools: InternalToolInfo[] | undefined;
	// Optional allowlist — see ServiceSendLLMMessageParams.allowedTools.
	allowedTools?: string[];
	// External-tool opt-in — see ServiceSendLLMMessageParams.allowExternalTools.
	allowExternalTools?: boolean;
} & SendLLMType



// can't send functions across a proxy, use listeners instead
export type BlockedMainLLMMessageParams = 'onText' | 'onFinalMessage' | 'onError' | 'abortRef'
export type MainSendLLMMessageParams = Omit<SendLLMMessageParams, BlockedMainLLMMessageParams> & { requestId: string } & SendLLMType

export type MainLLMMessageAbortParams = { requestId: string }

export type EventLLMMessageOnTextParams = Parameters<OnText>[0] & { requestId: string }
export type EventLLMMessageOnFinalMessageParams = Parameters<OnFinalMessage>[0] & { requestId: string }
export type EventLLMMessageOnErrorParams = Parameters<OnError>[0] & { requestId: string }

// service -> main -> internal -> event (back to main)
// (browser)









// These are from 'ollama' SDK
interface OllamaModelDetails {
	parent_model: string;
	format: string;
	family: string;
	families: string[];
	parameter_size: string;
	quantization_level: string;
	// Ollama's /api/tags exposes the model's context length in details.
	context_length?: number;
}

export type OllamaModelResponse = {
	name: string;
	modified_at: Date;
	size: number;
	digest: string;
	details: OllamaModelDetails;
	expires_at: Date;
	size_vram: number;
}

export type OpenaiCompatibleModelResponse = {
	id: string;
	created: number;
	object: 'model';
	owned_by: string;
	// llama.cpp exposes n_ctx in the model metadata so we can autodetect context window.
	meta?: { n_ctx?: number };
	// orcaRouter adds optional capability metadata (present only when populated upstream):
	// chat-capable endpoint list (e.g. ['openai','openai-response']), max context window, and
	// per-response output token cap.
	supported_endpoint_types?: string[] | null;
	context_length?: number | null;
	max_completion_tokens?: number | null;
}



// params to the true list fn
export type ModelListParams<ModelResponse> = {
	providerName: ProviderName;
	settingsOfProvider: SettingsOfProvider;
	onSuccess: (param: { models: ModelResponse[] }) => void;
	onError: (param: { error: string }) => void;
}

// params to the service
export type ServiceModelListParams<modelResponse> = {
	providerName: RefreshableProviderName;
	onSuccess: (param: { models: modelResponse[] }) => void;
	onError: (param: { error: any }) => void;
}

type BlockedMainModelListParams = 'onSuccess' | 'onError'
export type MainModelListParams<modelResponse> = Omit<ModelListParams<modelResponse>, BlockedMainModelListParams> & { providerName: RefreshableProviderName, requestId: string }

export type EventModelListOnSuccessParams<modelResponse> = Parameters<ModelListParams<modelResponse>['onSuccess']>[0] & { requestId: string }
export type EventModelListOnErrorParams<modelResponse> = Parameters<ModelListParams<modelResponse>['onError']>[0] & { requestId: string }




