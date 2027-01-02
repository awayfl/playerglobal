import { ConfigManager } from '@awayjs/core';

export interface IPlayerGlobalSettings {

	ENABLE_FILE_PICKER: boolean;

	ENABLE_PIXELBENDER_WEBGL: boolean;

	PIXELBENDER_JIT_BUDGET: number;
}

export const Settings: IPlayerGlobalSettings = ConfigManager.instance.addStore<any>('playerglobal', {

	/**
	 * @description Enable experimental File Picker
	 */
	ENABLE_FILE_PICKER: true,

	/**
	 * @description Enable WebGL acceleration for Pixel Bender (ShaderJob, ShaderFilter, GraphicsShaderFill)
	 */
	ENABLE_PIXELBENDER_WEBGL: true,

	/**
	 * @description Repeated Vector/ByteArray ShaderJobs whose estimated cost (pixels * ops) is within
	 * this budget are timed on WebGL and as compiled JS, and the faster one is used.
	 * Set to 0 to always use WebGL.
	 */
	PIXELBENDER_JIT_BUDGET: 10000000,

});
