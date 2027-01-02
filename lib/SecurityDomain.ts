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
import { EventDispatcher } from './events/EventDispatcher';
import { DisplayObject } from './display/DisplayObject';
import { DisplayObjectContainer } from './display/DisplayObjectContainer';
import { Stage } from './display/Stage';
import { Loader } from './display/Loader';
import { LoaderInfo } from './display/LoaderInfo';
import { MovieClip } from './display/MovieClip';
import { Graphics } from './display/Graphics';
import { GraphicsPath } from './display/GraphicsPath';
import { GraphicsShaderFill } from './display/GraphicsShaderFill';
import { GraphicsSolidFill } from './display/GraphicsSolidFill';
import { Shader } from './display/Shader';
import { ShaderData } from './display/ShaderData';
import { ShaderInput } from './display/ShaderInput';
import { ShaderJob } from './display/ShaderJob';
import { ShaderParameter } from './display/ShaderParameter';
import { ShaderParameterType } from './display/ShaderParameterType';
import { ShaderPrecision } from './display/ShaderPrecision';
import { GraphicsEndFill } from './display/GraphicsEndFill';
import { GraphicsGradientFill } from './display/GraphicsGradientFill';
import { GraphicsBitmapFill } from './display/GraphicsBitmapFill';
import { GraphicsStroke } from './display/GraphicsStroke';
import { GraphicsTrianglePath } from './display/GraphicsTrianglePath';
import { Bitmap } from './display/Bitmap';
import { BitmapData } from './display/BitmapData';
import { SimpleButton } from './display/SimpleButton';
import { TextField } from './text/TextField';
import { Point } from './geom/Point';
import { Event } from './events/Event';
import { KeyboardEvent } from './events/KeyboardEvent';
import { MouseEvent } from './events/MouseEvent';
import { TouchEvent } from './events/TouchEvent';
import { ProgressEvent } from './events/ProgressEvent';
import { ShaderEvent } from './events/ShaderEvent';
import { Rectangle } from './geom/Rectangle';
import { Matrix } from './geom/Matrix';
import { ColorTransform } from './geom/ColorTransform';
import { Transform } from './geom/Transform';
import { URLRequest } from './net/URLRequest';
import { URLLoader } from './net/URLLoader';
import { URLVariables } from './net/URLVariables';
import { SharedObject } from './net/SharedObject';
import { LoaderContext } from './system/LoaderContext';
import { Sound } from './media/Sound';
import { ID3Info } from './media/ID3Info';
import { TextFormat } from './text/TextFormat';
import { AXSecurityDomain, ByteArray, XMLNode } from '@awayfl/avm2';
import { Sprite } from './display/Sprite';
import { ApplicationDomain } from './system/ApplicationDomain';
import { TextSnapshot } from './text/TextSnapshot';
import { ExternalInterface } from './external/ExternalInterface';
import { Capabilities } from './system/Capabilities';
import { Security } from './system/Security';
import { fscommand } from './system/FSCommand';
import { SoundChannel } from './media/SoundChannel';
import { SoundTransform } from './media/SoundTransform';
import { SoundMixer } from './media/SoundMixer';
import { IOErrorEvent } from './events/IOErrorEvent';
import { Vector3D } from './geom/Vector3D';
import { Matrix3D } from './geom/Matrix3D';
import { PerspectiveProjection } from './geom/PerspectiveProjection';
import { Shape } from './display/Shape';
import { TimerEvent } from './events/TimerEvent';
import { GlowFilter } from './filters/GlowFilter';
import { BevelFilter } from './filters/BevelFilter';
import { BitmapFilter } from './filters/BitmapFilter';
import { BlurFilter } from './filters/BlurFilter';
import { ColorMatrixFilter } from './filters/ColorMatrixFilter';
import { ConvolutionFilter } from './filters/ConvolutionFilter';
import { DisplacementMapFilter } from './filters/DisplacementMapFilter';
import { DropShadowFilter } from './filters/DropShadowFilter';
import { GradientBevelFilter } from './filters/GradientBevelFilter';
import { GradientGlowFilter } from './filters/GradientGlowFilter';
import { ShaderFilter } from './filters/ShaderFilter';
import { ContextMenuBuiltInItems } from './ui/ContextMenuBuiltInItems';
import { ContextMenu } from './ui/ContextMenu';
import { ContextMenuItem } from './ui/ContextMenuItem';
import { FrameLabel } from './display/FrameLabel';
import { TextLineMetrics } from './text/TextLineMetrics';
import { FocusEvent } from './events/FocusEvent';
import { UncaughtErrorEvents } from './events/UncaughtErrorEvents';
import { NetConnection } from './net/NetConnection';
import { NetStream } from './net/NetStream';
import { Video } from './media/Video';
import { NetStatusEvent } from './events/NetStatusEvent';
import { AsyncErrorEvent } from './events/AsyncErrorEvent';
import { Responder } from './net/Responder';

export class Mouse {}

export class SecurityDomain extends AXSecurityDomain {
	public flash = {
		display: {
			EventDispatcher: EventDispatcher,
			DisplayObject: DisplayObject,
			DisplayObjectContainer: DisplayObjectContainer,
			Stage: Stage,
			Loader: Loader,
			LoaderInfo: LoaderInfo,
			MovieClip: MovieClip,
			Graphics: Graphics,
			GraphicsPath: GraphicsPath,
			GraphicsShaderFill: GraphicsShaderFill,
			GraphicsSolidFill: GraphicsSolidFill,
			Shader: Shader,
			ShaderData: ShaderData,
			ShaderInput: ShaderInput,
			ShaderJob: ShaderJob,
			ShaderParameter: ShaderParameter,
			ShaderParameterType: ShaderParameterType,
			ShaderPrecision: ShaderPrecision,
			GraphicsEndFill: GraphicsEndFill,
			GraphicsGradientFill: GraphicsGradientFill,
			GraphicsBitmapFill: GraphicsBitmapFill,
			GraphicsStroke: GraphicsStroke,
			GraphicsTrianglePath: GraphicsTrianglePath,
			Bitmap: Bitmap,
			BitmapData: BitmapData,
			SimpleButton: SimpleButton,
			Sprite: Sprite,
			Shape: Shape,
			FrameLabel: FrameLabel
		},
		events: {
			EventDispatcher: EventDispatcher,
			Event: Event,
			FocusEvent: FocusEvent,
			KeyboardEvent: KeyboardEvent,
			MouseEvent: MouseEvent,
			TouchEvent: TouchEvent,
			ProgressEvent: ProgressEvent,
			ShaderEvent: ShaderEvent,
			IOErrorEvent: IOErrorEvent,
			NetStatusEvent: NetStatusEvent,
			AsyncErrorEvent: AsyncErrorEvent,
			TimerEvent:TimerEvent,
			UncaughtErrorEvents: UncaughtErrorEvents,
		},
		external: {
			ExternalInterface: ExternalInterface
		},
		filters: {
			BevelFilter: BevelFilter,
			BitmapFilter: BitmapFilter,
			BlurFilter: BlurFilter,
			ColorMatrixFilter: ColorMatrixFilter,
			ConvolutionFilter: ConvolutionFilter,
			DisplacementMapFilter: DisplacementMapFilter,
			DropShadowFilter: DropShadowFilter,
			GlowFilter: GlowFilter,
			GradientBevelFilter: GradientBevelFilter,
			GradientGlowFilter: GradientGlowFilter,
			ShaderFilter: ShaderFilter,
		},
		text: {
			TextField: TextField,
			TextFormat: TextFormat,
			TextSnapshot: TextSnapshot,
			TextLineMetrics: TextLineMetrics,
		},
		geom: {
			Point: Point,
			Rectangle: Rectangle,
			Matrix: Matrix,
			ColorTransform: ColorTransform,
			Transform: Transform,
			Vector3D: Vector3D,
			Matrix3D: Matrix3D,
			PerspectiveProjection: PerspectiveProjection
		},
		net: {
			URLRequest: URLRequest,
			URLLoader: URLLoader,
			URLVariables: URLVariables,
			SharedObject: SharedObject,
			NetConnection: NetConnection,
			NetStream: NetStream,
			Responder: Responder
		},
		system: {
			ApplicationDomain: ApplicationDomain,
			Capabilities: Capabilities,
			LoaderContext: LoaderContext,
			Security: Security,
			fscommand: fscommand
		},
		ui: {
			ContextMenu: ContextMenu,
			ContextMenuItem: ContextMenuItem,
			ContextMenuBuiltInItems: ContextMenuBuiltInItems,
			Mouse: Mouse
		},
		utils: {
			ByteArray: ByteArray
		},
		media: {
			ID3Info: ID3Info,
			Sound: Sound,
			SoundChannel: SoundChannel,
			SoundTransform: SoundTransform,
			SoundMixer: SoundMixer,
			Video: Video
		},
		xml: {
			XMLDocument: XMLDocument,
			XMLNode: XMLNode
		}
	};
	//public player: any;//80pro Shumway.Player.Player;
	//public application: AXApplicationDomain;
}
