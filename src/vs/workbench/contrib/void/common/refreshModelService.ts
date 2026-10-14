/*--------------------------------------------------------------------------------------
 *  Copyright 2026 The A-Tech Corporation PTY LTD. All rights reserved.
 *  Licensed under the Apache License, Version 2.0. See LICENSE.txt for more information.
 *--------------------------------------------------------------------------------------*/

import { IVoidSettingsService } from './voidSettingsService.js';
import { ILLMMessageService } from './sendLLMMessageService.js';
import { ITokenCountingService } from './tokenCountingService.js';
import { Emitter, Event } from '../../../../base/common/event.js';
import { Disposable, IDisposable } from '../../../../base/common/lifecycle.js';
import { RefreshableProviderName, refreshableProviderNames, SettingsOfProvider } from './voidSettingsTypes.js';
import { OllamaModelResponse, OpenaiCompatibleModelResponse } from './sendLLMMessageTypes.js';
import { registerSingleton, InstantiationType } from '../../../../platform/instantiation/common/extensions.js';
import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';




type RefreshableState = ({
	state: 'init',
	timeoutId: null,
} | {
	state: 'refreshing',
	timeoutId: NodeJS.Timeout | null, // the timeoutId of the most recent call to refreshModels
} | {
	state: 'finished',
	timeoutId: null,
} | {
	state: 'error',
	timeoutId: null,
})


/*

user click -> error -> fire(error)
		   \> success -> fire(success)
	finally: keep polling

poll -> do not fire

*/
export type RefreshModelStateOfProvider = Record<RefreshableProviderName, RefreshableState>



const refreshBasedOn: { [k in RefreshableProviderName]: (keyof SettingsOfProvider[k])[] } = {
	ollama: ['_didFillInProviderSettings', 'endpoint'],
	ollamaCloud: ['_didFillInProviderSettings', 'apiKey'],
	vLLM: ['_didFillInProviderSettings', 'endpoint'],
	lmStudio: ['_didFillInProviderSettings', 'endpoint'],
	llamaCpp: ['_didFillInProviderSettings', 'endpoint'],
	aCoder: ['_didFillInProviderSettings', 'apiKey'],
	openAdapter: ['_didFillInProviderSettings', 'apiKey'],
	orcaRouter: ['_didFillInProviderSettings', 'apiKey'],
	// openAICompatible: ['_didFillInProviderSettings', 'endpoint', 'apiKey'],
}
const REFRESH_INTERVAL = 5_000
// const COOLDOWN_TIMEOUT = 300

const autoOptions = { enableProviderOnSuccess: true, doNotFire: true }

// element-wise equals
function eq<T>(a: T[], b: T[]): boolean {
	if (a.length !== b.length) return false
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false
	}
	return true
}
export interface IRefreshModelService {
	readonly _serviceBrand: undefined;
	startRefreshingModels: (providerName: RefreshableProviderName, options: { enableProviderOnSuccess: boolean, doNotFire: boolean }) => void;
	onDidChangeState: Event<RefreshableProviderName>;
	state: RefreshModelStateOfProvider;
}

export const IRefreshModelService = createDecorator<IRefreshModelService>('RefreshModelService');

export class RefreshModelService extends Disposable implements IRefreshModelService {

	readonly _serviceBrand: undefined;

	private readonly _onDidChangeState = new Emitter<RefreshableProviderName>();
	readonly onDidChangeState: Event<RefreshableProviderName> = this._onDidChangeState.event; // this is primarily for use in react, so react can listen + update on state changes


	constructor(
		@IVoidSettingsService private readonly voidSettingsService: IVoidSettingsService,
		@ILLMMessageService private readonly llmMessageService: ILLMMessageService,
		@ITokenCountingService private readonly tokenCountingService: ITokenCountingService,
	) {
		super()


		const disposables: Set<IDisposable> = new Set()

		const initializeAutoPollingAndOnChange = () => {
			this._clearAllTimeouts()
			disposables.forEach(d => d.dispose())
			disposables.clear()

			if (!voidSettingsService.state.globalSettings.autoRefreshModels) return

			for (const providerName of refreshableProviderNames) {

				// const { '_didFillInProviderSettings': enabled } = this.voidSettingsService.state.settingsOfProvider[providerName]
				this.startRefreshingModels(providerName, autoOptions)

				// every time providerName.enabled changes, refresh models too, like a useEffect
				let relevantVals = () => refreshBasedOn[providerName].map(settingName => voidSettingsService.state.settingsOfProvider[providerName][settingName])
				let prevVals = relevantVals() // each iteration of a for loop has its own context and vars, so this is ok
				disposables.add(
					voidSettingsService.onDidChangeState(() => { // we might want to debounce this
						const newVals = relevantVals()
						if (!eq(prevVals, newVals)) {

							const prevEnabled = prevVals[0] as boolean
							const enabled = newVals[0] as boolean

							// if it was just enabled, or there was a change and it wasn't to the enabled state, refresh
							if ((enabled && !prevEnabled) || (!enabled && !prevEnabled)) {
								// if user just clicked enable, refresh
								this.startRefreshingModels(providerName, autoOptions)
							}
							else {
								// else if user just clicked disable, don't refresh

								// //give cooldown before re-enabling (or at least re-fetching)
								// const timeoutId = setTimeout(() => this.refreshModels(providerName, !enabled), COOLDOWN_TIMEOUT)
								// this._setTimeoutId(providerName, timeoutId)
							}
							prevVals = newVals
						}
					})
				)
			}
		}

		// on mount (when get init settings state), and if autoRefreshModels changes,
		// (re)initialize auto-polling. The settings emitter fires arg-less, so we
		// can't filter by a changed-key payload — instead we track the previous
		// value of autoRefreshModels and re-initialize only when it actually flips,
		// to avoid churning the polling setup on every unrelated state change.
		let prevAutoRefresh: boolean | undefined = undefined
		voidSettingsService.waitForInitState.then(() => {
			initializeAutoPollingAndOnChange()
			prevAutoRefresh = voidSettingsService.state.globalSettings.autoRefreshModels
			this._register(
				voidSettingsService.onDidChangeState(() => {
					const cur = voidSettingsService.state.globalSettings.autoRefreshModels
					if (cur !== prevAutoRefresh) {
						prevAutoRefresh = cur
						initializeAutoPollingAndOnChange()
					}
				})
			)
		})

	}

	state: RefreshModelStateOfProvider = {
		ollama: { state: 'init', timeoutId: null },
		ollamaCloud: { state: 'init', timeoutId: null },
		vLLM: { state: 'init', timeoutId: null },
		lmStudio: { state: 'init', timeoutId: null },
		llamaCpp: { state: 'init', timeoutId: null },
		aCoder: { state: 'init', timeoutId: null },
		openAdapter: { state: 'init', timeoutId: null },
		orcaRouter: { state: 'init', timeoutId: null },
	}


	// start listening for models (and don't stop)
	startRefreshingModels: IRefreshModelService['startRefreshingModels'] = (providerName, options) => {

		this._clearProviderTimeout(providerName)

		this._setRefreshState(providerName, 'refreshing', options)

		const autoPoll = () => {
			if (this.voidSettingsService.state.globalSettings.autoRefreshModels) {
				// resume auto-polling
				const timeoutId = setTimeout(() => this.startRefreshingModels(providerName, autoOptions), REFRESH_INTERVAL)
				this._setTimeoutId(providerName, timeoutId)
			}
		}
		const listFn = providerName === 'ollama' ? this.llmMessageService.ollamaList
			: this.llmMessageService.openAICompatibleList

		listFn({
			providerName,
			onSuccess: ({ models }) => {
				// set the models to the detected models
				this.voidSettingsService.setAutodetectedModels(
					providerName,
					models.filter(model => {
						// orcaRouter: /v1/models includes non-chat models (embeddings, image,
						// video). Only exclude a model when the server positively marks it as
						// lacking an openai* chat endpoint; unknown/absent types are kept.
						if (providerName === 'orcaRouter') {
							const endpointTypes = (model as OpenaiCompatibleModelResponse).supported_endpoint_types
							if (Array.isArray(endpointTypes) && endpointTypes.length > 0 && !endpointTypes.some(t => t.startsWith('openai')))
								return false
							return true
						}
						return true
					}).map(model => {
						if (providerName === 'ollama') return (model as OllamaModelResponse).name;
						else if (providerName === 'ollamaCloud') return (model as OpenaiCompatibleModelResponse).id;
						else if (providerName === 'vLLM') return (model as OpenaiCompatibleModelResponse).id;
						else if (providerName === 'lmStudio') return (model as OpenaiCompatibleModelResponse).id;
						else if (providerName === 'llamaCpp') return (model as OpenaiCompatibleModelResponse).id;
						else if (providerName === 'aCoder') return (model as OpenaiCompatibleModelResponse).id;
						else if (providerName === 'openAdapter') return (model as OpenaiCompatibleModelResponse).id;
						else if (providerName === 'orcaRouter') return (model as OpenaiCompatibleModelResponse).id;
						else throw new Error(`refreshMode fn: unknown provider ${providerName}`);
					}),
					{ enableProviderOnSuccess: options.enableProviderOnSuccess, hideRefresh: options.doNotFire }
				)

				// Cache autodetected context windows so TokenCountingService uses the real
				// server context instead of the conservative 8192 default.
				// - llamaCpp: /v1/models -> data[].meta.n_ctx
				// - lmStudio: /api/v0/models -> merged into OpenAI model meta.n_ctx
				// - ollamaCloud: /api/show -> model_info.<arch>.context_length (merged into meta.n_ctx)
				// - ollama: /api/tags -> models[].details.context_length
				// - orcaRouter: /v1/models -> data[].context_length (server capability metadata)
				if (providerName === 'orcaRouter') {
					for (const model of models as OpenaiCompatibleModelResponse[]) {
						const ctx = model.context_length;
						if (typeof ctx === 'number' && ctx > 0) {
							this.tokenCountingService.setDynamicContextWindow(model.id, ctx);
						}
					}
				}
				else if (providerName === 'llamaCpp' || providerName === 'lmStudio' || providerName === 'ollamaCloud') {
					for (const model of models as OpenaiCompatibleModelResponse[]) {
						const nCtx = model.meta?.n_ctx;
						if (typeof nCtx === 'number' && nCtx > 0) {
							this.tokenCountingService.setDynamicContextWindow(model.id, nCtx);
						}
					}
				}
				else if (providerName === 'ollama') {
					for (const model of models as OllamaModelResponse[]) {
						const ctx = model.details?.context_length;
						if (typeof ctx === 'number' && ctx > 0) {
							this.tokenCountingService.setDynamicContextWindow(model.name, ctx);
						}
					}
				}

				if (options.enableProviderOnSuccess) this.voidSettingsService.setSettingOfProvider(providerName, '_didFillInProviderSettings', true)

				this._setRefreshState(providerName, 'finished', options)
				autoPoll()
			},
			onError: ({ error }) => {
				this._setRefreshState(providerName, 'error', options)
				autoPoll()
			}
		})


	}

	_clearAllTimeouts() {
		for (const providerName of refreshableProviderNames) {
			this._clearProviderTimeout(providerName)
		}
	}

	_clearProviderTimeout(providerName: RefreshableProviderName) {
		// cancel any existing poll
		if (this.state[providerName].timeoutId) {
			clearTimeout(this.state[providerName].timeoutId)
			this._setTimeoutId(providerName, null)
		}
	}

	private _setTimeoutId(providerName: RefreshableProviderName, timeoutId: NodeJS.Timeout | null) {
		this.state[providerName].timeoutId = timeoutId
	}

	private _setRefreshState(providerName: RefreshableProviderName, state: RefreshableState['state'], options?: { doNotFire: boolean }) {
		if (options?.doNotFire) return
		this.state[providerName].state = state
		this._onDidChangeState.fire(providerName)
	}
}

registerSingleton(IRefreshModelService, RefreshModelService, InstantiationType.Eager);

