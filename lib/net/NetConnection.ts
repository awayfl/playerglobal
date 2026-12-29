import { EventDispatcher } from '../events/EventDispatcher';
import { axCoerceString, ASArray, ASObject } from '@awayfl/avm2';
import { somewhatImplemented, release } from '@awayfl/swf-loader';
import { Responder } from './Responder';
import { SecurityDomain } from '../SecurityDomain';

/**
 * Copyright 2014 Mozilla Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// Class: NetConnection

export const NOT_CONNECTED = { code: 2126, message: 'NetConnection object must be connected.' };
const ZERO_NONCE = '0000000000000000000000000000000000000000000000000000000000000000';

export function dispatchNetStatus(target: EventDispatcher, code: string, level: string = 'status',
	description: string = null): void {
	const sec = <SecurityDomain> target.sec;
	const info: any = { code: code, level: level };
	if (description != null)
		info.description = description;
	try {
		target.dispatchEvent(new sec.flash.events.NetStatusEvent('netStatus', false, false, sec.createObjectFromJS(info)));
	} catch (e) {
		console.error('[NetStatusEvent] ' + code, e);
	}
}

export class NetConnection extends EventDispatcher {

	// Called whenever the class is initialized.
	static classInitializer: any = null;
	static forceNativeConstructor: boolean = true;

	private _connected: boolean;
	private _uri: string;
	private _client: ASObject;
	private _objectEncoding: number /*uint*/;
	private _proxyType: string;
	private _maxPeerConnections: number /*uint*/;
	public _streams: { close(): void }[];

	constructor () {
		super();
		this._connected = false;
		this._uri = null;
		this._client = <any> this;
		this._proxyType = 'none';
		this._objectEncoding = NetConnection.defaultObjectEncoding;
		this._maxPeerConnections = 8;
		this._streams = [];
	}

	close() {
		if (this._uri == null)
			return;
		const wasConnected = this._connected;
		this._connected = false;
		this._uri = null;
		const streams = this._streams.slice();
		for (let i = 0; i < streams.length; i++)
			streams[i].close();
		if (wasConnected)
			dispatchNetStatus(this, 'NetConnection.Connect.Closed');
	}

	addHeader(_operation: string, _mustUnderstand: Boolean = false, _param: any = null): void {
		release || somewhatImplemented('public flash.net.NetConnection::addHeader');
	}

	call(_command: string, _responder: Responder /* more args can be provided */): void {
		release || somewhatImplemented('public flash.net.NetConnection::call');
	}

	// AS -> JS Bindings
	static _defaultObjectEncoding: number /*uint*/ = 3 /* AMF3 */;
	static get defaultObjectEncoding(): number /*uint*/ {
		return NetConnection._defaultObjectEncoding;
	}

	static set defaultObjectEncoding(version: number /*uint*/) {
		version = version >>> 0;
		NetConnection._defaultObjectEncoding = version;
	}

	get connected(): boolean {
		return this._connected;
	}

	get uri(): string {
		return this._uri;
	}

	connect(command: string): void {
		command = axCoerceString(command);
		this.close();
		if (command == null) {
			this._uri = 'null';
			this._connected = true;
			dispatchNetStatus(this, 'NetConnection.Connect.Success');
			return;
		}
		this._uri = command;
		// HTTP remoting connects silently; RTMP is not supported
		if (/^rtm/i.test(command)) {
			setTimeout(() => {
				if (this._uri === command)
					dispatchNetStatus(this, 'NetConnection.Connect.Failed', 'error');
			}, 0);
		}
	}

	get client(): ASObject {
		return this._client;
	}

	set client(object: ASObject) {
		this._client = object;
	}

	get objectEncoding(): number /*uint*/ {
		return this._objectEncoding;
	}

	set objectEncoding(version: number /*uint*/) {
		this._objectEncoding = version >>> 0;
	}

	get proxyType(): string {
		return this._proxyType;
	}

	set proxyType(ptype: string) {
		this._proxyType = axCoerceString(ptype);
	}

	private _check(): void {
		if (!this._connected)
			this.sec.throwError('ArgumentError', NOT_CONNECTED);
	}

	get connectedProxyType(): string {
		this._check();
		return 'none';
	}

	get usingTLS(): boolean {
		this._check();
		return false;
	}

	get protocol(): string {
		this._check();
		return 'rtmp';
	}

	get maxPeerConnections(): number /*uint*/ {
		return this._maxPeerConnections;
	}

	set maxPeerConnections(maxPeers: number /*uint*/) {
		this._maxPeerConnections = maxPeers >>> 0;
	}

	get nearID(): string {
		this._check();
		return '';
	}

	get farID(): string {
		this._check();
		return '';
	}

	get nearNonce(): string {
		this._check();
		return ZERO_NONCE;
	}

	get farNonce(): string {
		this._check();
		return ZERO_NONCE;
	}

	get unconnectedPeerStreams(): ASArray {
		this._check();
		return this.sec.createArrayUnsafe([]);
	}
}
