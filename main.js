import { createSSRApp } from 'vue'
import App from './App.vue'
import { BluetoothManager } from './api/bluetooth-manager.js'
import dataProcessor from './api/data-processor.js'
import { initErrorTrap } from './common/error-trap.js'
import { initRuntimeLog } from './common/runtime-log.js'

export function createApp() {
	const app = createSSRApp(App)

	initErrorTrap(app)
	initRuntimeLog()

	// 独立 App 只操作反窃电设备。引擎名必须是 antiTheft：
	// common/ble-session.js 按引擎名记忆上次设备，common/bluetooth-context.js 按路由
	// 把 pages/anti-theft/ 分流到 uni.$antiTheftBM；名字对不上会连不上或不会自动重连。
	const antiTheftBM = new BluetoothManager('antiTheft')
	uni.$antiTheftBM = antiTheftBM
	// 兼容仍按 debug 查找管理器的共享组件；指向同一实例，不再注册额外监听器。
	uni.$debugBM = antiTheftBM
	app.config.globalProperties.$bluetoothManager = antiTheftBM
	app.config.globalProperties.$dataProcessor = dataProcessor
	console.log('[反窃电引擎] 已就绪')

	app.mixin({
		mounted() {
			const bm = this.$bluetoothManager
			console.log('[挂载] 引擎 =', bm && bm.instanceName)
		}
	})

	return { app }
}
