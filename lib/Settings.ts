import { ConfigManager } from '@awayjs/core';

export interface IPlayerGlobalSettings {

	ENABLE_FILE_PICKER: boolean;

	ENABLE_PIXELBENDER_WEBGL: boolean;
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

});
