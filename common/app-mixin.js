/**
 * App 端引擎混入（替代小程序端的 common/auth-check.js）
 *
 * 为什么单独一份：
 *   auth-check 的 beforeCreate 除了鉴权，还负责按页面路由把对应蓝牙引擎
 *   写进 this.$bluetoothManager。App 端不登录，但这段「引擎分流」必须保留 ——
 *   去掉之后页面会落到 debug 引擎上（设备连上了也用不了）。
 *
 * 本仓库只有一个设备页 pages/anti-theft/，固定使用 antiTheftBM。
 * 不按路由判断：beforeCreate 阶段 getCurrentPages() 在 App 端可能还拿不到当前页，
 * route 为空时会落到别的引擎，表现就是「顶栏显示已连接，但页面指令无响应」。
 */
export default {
  beforeCreate() {
    // 页面创建时引擎可能还没挂到 uni 上，等 onLoad 再兜底补一次
    this.$bluetoothManager = uni.$antiTheftBM || uni.$debugBM || null;
  },

  onLoad() {
    // 兜底：确保页面用的就是真正建立连接的那个引擎
    if (!this.$bluetoothManager && uni.$antiTheftBM) {
      this.$bluetoothManager = uni.$antiTheftBM;
    }
  }
};
