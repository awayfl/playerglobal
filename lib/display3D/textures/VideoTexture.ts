import { TextureBase } from './TextureBase';

export class VideoTexture extends TextureBase {
	static classInitializer: any = null;
	static axClass: typeof VideoTexture;

	constructor() {
		super();
	}

	public get videoWidth(): number { return 0; }
	public get videoHeight(): number { return 0; }
	public attachNetStream(_netStream: any): void {}
	public attachCamera(_theCamera: any): void {}
}
