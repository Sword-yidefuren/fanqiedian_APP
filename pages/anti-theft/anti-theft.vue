<template>
  <view class="container">
    <!-- 状态栏占位（对齐调试宝原生导航栏高度，避免页头顶到状态栏） -->
    <view class="status-bar" :style="{height: (statusBarHeight + 44) + 'px'}"></view>
    <view class="top-bar">
      <!-- 入口页没有上一级可返回，不放返回箭头；保留左侧占位保持标题居中、胶囊靠右 -->
      <view class="back-btn"></view>
      <text class="title">{{ pageTitle }}</text>
      <!-- 顶栏连接状态胶囊：点开 = 底部连接抽屉（原来的「蓝牙设置」整屏 Tab 已取消） -->
      <view class="top-bar-chip">
        <ble-status-chip @chip-tap="openBleDrawer" />
      </view>
    </view>

    <!-- 未连接提示条：本页多数按钮在未连接时是 disabled（点了没反馈），
         所以给一条可点的横幅，明确告诉用户「去哪儿连」 -->
    <view class="conn-banner" v-if="!bleConnected" @click="openBleDrawer">
      <text class="conn-banner-text">未连接设备，点击此处连接</text>
      <text class="conn-banner-arrow">›</text>
    </view>

    <!-- 钳表页不走外层 scroll-view（它自带 flex:1 滚动区），避免死区与嵌套滚动冲突 -->
    <scroll-view :style="activeTab !== 'clamp' ? '' : 'display:none'" class="main-content" scroll-y="true" :scroll-top="mainScrollTop">

      <!-- Tab 2/3 合并: 抄表配置 -->
      <view v-if="activeTab === 'network' || activeTab === 'meter'" class="net-container">
      <!-- ========== 1. 抄读信息配置 (移到最上方，高频操作直达) ========== -->
      <view class="card meter-archive-card">
        <view class="card-title">
          <text class="card-title-text">抄读信息配置 ({{ validMeterCount }}台)</text>
        </view>
        <view class="config-header">
          <text class="col-addr">电表表号</text>
          <text class="col-nid">网络标识符</text>
          <text class="col-proto">抄读协议</text>
          <text class="col-ratio">变比</text>
          <text class="col-del">删除</text>
        </view>
        <scroll-view class="archive-scroll" scroll-y="true" :key="_archiveKey" :style="{ height: archiveScrollHeight }">
          <view v-for="(row, idx) in meterConfigTable" :key="row.rowUid" class="config-row">
            <input class="col-addr config-input" placeholder="12位表号" :value="row.addr" @input="onMeterNumberInput(idx, $event)" @blur="onMeterNumberBlur(idx)" />
            <text class="col-nid">{{ row.nid || '--' }}</text>
            <radio-group class="col-proto" @change="e => _onRowProtocolChange(idx, e)">
              <label><radio value="698" :checked="row.protocol === '698'" />698</label>
              <label><radio value="645" :checked="row.protocol === '645'" />645</label>
            </radio-group>
            <!-- 替换后：外层 view 负责占表格的列宽，内层 input 负责缩小体积 -->
            <view class="col-ratio ratio-wrap">
              <input class="config-input ratio-input" type="digit" placeholder="1" :value="row.ratio || 1" @input="onMeterRatioInput(idx, $event)" />
            </view>
            <button class="col-del btn-del" @click="removeMeterRow(idx)">-</button>
          </view>
          <view v-if="meterConfigTable.length === 0" class="archive-empty">暂无电表，点击下方「手动添加」或「扫码添加」</view>
        </scroll-view>
        <!-- 底部操作行：手动添加 / 扫码添加 / 保存 -->
        <view class="archive-action-row">
          <button class="btn-archive-add" @click="addMeterRow">＋ 手动</button>
          <button class="btn-archive-add" @click="scanAddMeter">扫码</button>
          <button class="btn-archive-save" @click="saveMeterArchive">保存</button>
        </view>
      </view>

      <!-- ========== 2. 电表搜索 (三键一行 + 节点列表内嵌) ========== -->
      <view class="card search-card">
        <view class="card-title"><text class="card-title-text">电表搜索</text></view>
        <view class="btn-row search-btn-row">
          <button class="btn-detect" :class="{ 'btn-searching': _listenTimer }" :disabled="_listenTimer || !bleConnected" @click="startListen">{{ _listenTimer ? '侦听中...' : (bleConnected ? '启动侦听' : '请点右上角连接设备') }}</button>
          <button class="btn-detect btn-stop" :disabled="!_listenTimer" @click="stopListen">停止侦听</button>
          <button class="btn-detect btn-clear" :disabled="nodeList.length === 0" @click="nodeList = []; meterConfigTable = []; clearResults()">清空列表</button>
          <button class="btn-detect btn-export" :disabled="nodeList.length === 0" @click="exportSearchResult">导出</button>
        </view>
        <text class="status-text status-green" v-if="nodeList.length > 0">{{ _nodeSearchKeyword ? ('匹配 ' + filteredNodes.length + ' / ' + nodeList.length + ' 个节点') : ('找到 ' + nodeList.length + ' 个节点') }}</text>
        <text class="status-text status-listening" v-else-if="_listenTimer">侦听中...每2秒刷新一次</text>
        <text class="status-text status-empty" v-else>点击启动侦听开始搜索</text>

        <!-- 节点选择区（原「电表配置」弹窗内嵌）：有节点时显示，随页面滚动自然展开 -->
        <view class="node-panel" v-if="nodeList.length > 0">
          <view class="node-panel-head" id="nodeSearchAnchor">
            <input class="node-panel-search" placeholder="检索表号..." :value="_nodeSearchKeyword" confirm-type="search" :adjust-position="false" @input="onSearchInput" @focus="onSearchFocus" @blur="onSearchBlur" @keyboardheightchange="onSearchKeyboard" />
            <text class="selected-count">已选 {{ selectedNodes.length }} 个节点</text>
            <button class="btn-insert" :disabled="selectedNodes.length === 0" @click="insertSelectedNodes">插入节点</button>
          </view>
          <view class="node-table-header">
            <text class="th th-check"></text>
            <text class="th th-mac" style="text-align:center">电表号</text>
            <text class="th th-nid">网络ID</text>
            <text class="th th-rssi">信号强度</text>
          </view>
          <view class="node-list">
            <view v-for="(n, idx) in filteredNodes" :key="idx" class="node-table-row" :class="{ 'row-alt': idx % 2 === 1 }" @click="toggleNodeSelect(n.mac)" @longpress="ignoreNode(n.mac)">
              <view class="td td-check">
                <view class="checkbox" :class="{ checked: selectedNodes.indexOf(n.mac) !== -1 }">
                  <text v-if="selectedNodes.indexOf(n.mac) !== -1">&#10003;</text>
                </view>
              </view>
              <text class="td td-mac">{{ n.mac }}</text>
              <text class="td td-nid">{{ n.nid || '--' }}</text>
              <text class="td td-rssi">{{ n.rssi }}</text>
            </view>
            <view v-if="filteredNodes.length === 0" class="modal-empty">{{ _nodeSearchKeyword ? '未找到匹配节点' : '暂无节点' }}</view>
          </view>
        </view>
      </view>

      <!-- 检索聚焦期间的底部占位：列表收缩后内容仍足够长，检索行才能贴顶不被键盘覆盖（失焦后收回） -->
      <view :style="{ height: searchSpacerHeight + 'px' }"></view>
    </view>

      <!-- ========== Tab 4: 参数配置（从「抄表配置」分流出的网络层操作） ========== -->
      <view v-if="activeTab === 'params'" class="tab-content params-container">

        <!-- 1. 设备信息（电池 + 版本 + 网络状态 三合一，一键查询） -->
        <view class="card">
          <view class="card-title">
            <text class="card-title-text">设备信息</text>
            <button class="btn-ghost" :disabled="!bleConnected || deviceQuerying" @click="queryAllDeviceInfo">{{ deviceQuerying ? '查询中...' : '一键查询' }}</button>
          </view>
          <view class="info-row"><text class="info-label">电池电量</text><text class="info-value">{{ batteryPercentText || '--' }}</text></view>
          <view class="info-row"><text class="info-label">电池电压</text><text class="info-value">{{ batteryVoltageText || '--' }}</text></view>
          <view class="info-row"><text class="info-label">主控版本</text><text class="info-value">{{ mcuVersion || '--' }}</text></view>
          <view class="info-row"><text class="info-label">联网状态</text><text class="info-value">{{ netStatusText || '--' }}</text></view>
          <text class="status-text status-hint" v-if="!bleConnected">请点右上角连接设备</text>
        </view>

        <!-- 2. 灯光控制（协议无读状态功能项，不做开/关高亮，只回显本次结果） -->
        <view class="card">
          <view class="card-title"><text class="card-title-text">灯光控制</text></view>
          <view class="btn-row">
            <button class="btn-solid" :disabled="ledSending || !bleConnected" @click="ledAllOn">开启灯光</button>
            <button class="btn-ghost" :disabled="ledSending || !bleConnected" @click="ledAllOff">关闭灯光</button>
          </view>
          <text class="status-text" v-if="ledSending">下发中...</text>
          <text class="status-text status-green" v-else-if="ledResultOk">灯光配置成功</text>
          <text class="status-text status-error" v-else-if="ledResultText">{{ ledResultText }}</text>
            <text class="status-text status-hint" v-else>{{ bleConnected ? '控制设备全局 LED 指示灯' : '请点右上角连接设备' }}</text>
        </view>

        <!-- 3. 网络配置（频段搜索 + 手动入网 合流成一个流程卡） -->
        <view class="card">
          <view class="card-title"><text class="card-title-text">网络配置</text></view>

          <!-- 频段档位下拉：选项表由 scene 决定（国网 5 项 / 南网 4 项，末项恒为「全频段」） -->
          <picker class="scan-picker" mode="selector" :range="bandOptions" :value="scanOptionIdx"
                  :disabled="netScanning" @change="onBandSelect">
            <view class="scan-mode-view" :class="{ 'scan-mode-disabled': netScanning }">
              <text class="scan-mode-label">搜索频段</text>
              <text class="scan-mode-value">{{ scanModeLabel }} ▾</text>
            </view>
          </picker>

          <view class="btn-row">
            <button class="btn-solid" :disabled="netScanning" @click="startFullScan">{{ netScanning ? '搜索中...' : '启动搜索' }}</button>
            <button class="btn-ghost-danger" :disabled="!netScanning" @click="stopFullScan">停止</button>
          </view>
          <text class="status-text" v-if="netScanning">搜索中... (第{{ scanRound }}轮) · {{ scanModeLabel }}</text>
          <text class="status-text status-green" v-if="netList.length > 0">找到 {{ netList.length }} 个网络</text>
          <text class="status-text status-hint" v-else-if="!netScanning">选择频段后点击启动搜索</text>
          <scroll-view class="net-list-scroll" scroll-y="true" v-if="netList.length > 0">
            <view v-for="(net, idx) in netList" :key="idx" class="net-row" :class="{ 'row-alt': idx % 2 === 1 }">
              <text class="td-num">{{ idx + 1 }}</text>
              <text class="td-mac">{{ net.ccoMacFormatted || net.ccoMac }}</text>
              <text class="td-rssi">信号:{{ net.rssiRaw }}</text>
              <text class="td-band">频段:{{ net.freqBand }}</text>
            </view>
          </scroll-view>

          <!-- 入网配置 -->
          <view class="form-item" v-if="netList.length > 0">
            <picker mode="selector" :range="networkOptions" @change="onNetworkSelect">
              <view class="picker">{{ selectedNetLabel || '请选择网络' }}</view>
            </picker>
          </view>
          <view class="no-net-tip" v-if="netList.length === 0"><text>搜索到网络后，可在此选择并完成入网</text></view>
          <button class="btn-solid" :disabled="netList.length === 0 || selectedNetIdx < 0" @click="configNetwork">入网配置</button>
          <text class="status-text" v-if="configuring">配置中...</text>
          <text class="status-text status-green" v-if="configResult">{{ configResult }}</text>
        </view>

      </view>

    </scroll-view>

    <view :style="activeTab === 'clamp' ? '' : 'display:none'" class="clamp-page">
      <!-- Tab 3: 钳表监测 —— 独立三段式 Flex（固定区 + flex:1 滚动区），不再进外层 scroll-view -->
      <!-- ========== 2-1 固定区：首屏直达，不参与滚动 ========== -->
      <view class="clamp-fixed">
        <!-- 白卡重构：大字卡 + 三栏数值合并为一张白底卡片，去掉全部渐变色块，与下方曲线卡/表格卡风格统一 -->
        <view class="clamp-big-card">
          <view class="clamp-big-head">
            <text class="clamp-big-label">线路电流 (A)</text>
            <view class="clamp-big-badges">
              <text v-if="clampNoResp" class="clamp-warn-badge">钳表无回包</text>
              <text class="clamp-rec-badge" :class="{ on: clampRecording }">{{ clampRecording ? '采集中' : '已停止' }}</text>
            </view>
          </view>
          <text class="clamp-big-value">{{ clampCurrentValue }}</text>
          <!-- 状态解释：避免用户把「线路电流 0 → 计量/损耗 --」误判成算法失效 -->
          <view v-if="clampNoResp" class="clamp-hint-warn">
            钳表连续无回包，线路电流不可用 → 计量/损耗无法计算。请检查钳表接线/传感器是否接入本设备。
          </view>
          <view v-else-if="clampMeterValue === '--' && clampMeterList.length > 0" class="clamp-hint-warn">
            计量/损耗需以线路电流为基准：请先确保钳表采集正常（线路电流 &gt; 0）并完成一次全量抄读。
          </view>

          <!-- 窃电分析三栏 (计量抄读时更新)：标签并入色块，数值在上、标签在下 -->
          <view class="clamp-three-cols">
            <view class="clamp-col-card">
              <text class="clamp-col-value clamp-col-line">{{ clampSnapLine }}</text>
              <text class="clamp-col-label">线路 (A)</text>
            </view>
            <view class="clamp-col-card">
              <text class="clamp-col-value clamp-col-meter">{{ clampMeterValue }}</text>
              <text class="clamp-col-label">计量 (A)</text>
            </view>
            <view class="clamp-col-card">
              <text class="clamp-col-value clamp-col-loss" :class="{ 'clamp-loss-danger': clampLossWarning }">{{ clampLossValue }}</text>
              <text class="clamp-col-label">损耗 (A)</text>
            </view>
          </view>
        </view>

        <!-- 控制面板（固定区）：只保留最高频的两个操作，进页面无需滑动即可点击。
             记录周期 / 导出数据 / 清除结果 / 清除曲线 已下沉到滚动区 .clamp-secondary-controls -->
        <view class="clamp-control-card">
          <view class="clamp-btn-row">
            <button class="clamp-btn" :class="clampRecording ? 'clamp-btn-stop' : 'clamp-btn-start'" @click="toggleClampRecording">
              {{ clampRecording ? '停止采集' : (clampDataPoints.length > 0 ? '继续采集' : '开始采集') }}
            </button>
            <button class="clamp-btn clamp-btn-readall" :class="{ 'clamp-btn-reading': _clampMeterReading }" :disabled="clampMeterList.length === 0 || _clampMeterReading" @click="readAllMeters">
              {{ _clampMeterReading ? ('抄读中 ' + clampReadDone + '/' + clampReadTotal) : '全量抄读' }}
            </button>
          </view>
        </view>
      </view>

      <!-- ========== 2-2 滚动区：flex:1 独占剩余高度 ========== -->
      <scroll-view class="clamp-scroll" scroll-y="true">
        <!-- 电流曲线图 -->
        <view class="clamp-chart-card">
          <view class="clamp-chart-title">历史电流曲线（{{ clampChartElapsed }}s / {{ clampDataPoints.length }}个采样点）</view>
          <view class="clamp-chart-wrapper">
            <view class="clamp-y-title">电流(A)</view>
            <view class="clamp-canvas-area">
              <canvas canvas-id="antiTheftChart" id="antiTheftChart" class="clamp-chart-canvas" disable-scroll="true"></canvas>
            </view>
          </view>
        </view>

        <!-- ========== 计量电流抄读 ========== -->
        <view class="clamp-meter-section">
          <view class="clamp-meter-header">
            <text class="clamp-meter-section-title">计量电流抄读</text>
            <text class="clamp-meter-count" v-if="clampMeterList.length > 0">{{ _clampMeterReading ? ('已抄回 ' + clampReadDone + '/' + clampReadTotal + ' 台') : (clampMeterList.length + '台电表') }}</text>
          </view>
          <!-- 全量抄读进度条（抄读中显示） -->
          <view class="clamp-read-progress" v-if="_clampMeterReading && clampReadTotal > 0">
            <view class="clamp-read-progress-bar" :style="{ width: (clampReadDone / clampReadTotal * 100) + '%' }"></view>
          </view>

          <!-- 电表列表 -->
          <view class="clamp-meter-table" v-if="clampMeterList.length > 0">
            <view class="clamp-meter-table-head">
              <text class="th-status"></text>
              <text class="th-addr">电表号</text>
              <text class="th-proto">协议</text>
              <text class="th-val">A相(A)</text>
              <text class="th-val">B相(A)</text>
              <text class="th-val">C相(A)</text>
              <text class="th-act">操作</text>
            </view>
            <view v-for="(meter, idx) in clampMeterList" :key="meter.addr + '_' + idx" class="clamp-meter-row" :class="{ 'row-alt': idx % 2 === 1 }">
              <text class="td-status" :class="{ 'st-ok': clampReadStatus(meter) === 'ok', 'st-fail': clampReadStatus(meter) === 'fail', 'st-pending': clampReadStatus(meter) === 'pending' }">{{ clampReadStatus(meter) === 'ok' ? '✓' : (clampReadStatus(meter) === 'fail' ? '×' : (clampReadStatus(meter) === 'pending' ? '•' : '')) }}</text>
              <text class="td-addr">{{ meter.addr }}</text>
              <text class="td-proto" :class="{ 'proto-698': meter.protocol === '698' }">{{ meter.protocol === '645' ? '645' : '698' }}</text>
              <text class="td-val">{{ clampMeterResults[meter.addr]?.ia ?? '--' }}</text>
              <text class="td-val">{{ clampMeterResults[meter.addr]?.ib ?? '--' }}</text>
              <text class="td-val">{{ clampMeterResults[meter.addr]?.ic ?? '--' }}</text>
              <button class="btn-meter-read" @click="readSingleMeter(meter)">抄读</button>
            </view>
          </view>

          <!-- 空状态（「全量抄读 / 清除结果」已上提到固定区控制面板，此处不再重复） -->
          <view class="clamp-meter-empty" v-else>
            <text>暂无存档电表</text>
            <text class="clamp-meter-hint">请先在「抄表配置」中搜表 → 选择协议 → 保存档案</text>
          </view>
        </view>

        <!-- ========== 次级控制：记录周期 + 导出 / 清除 ==========
             从固定区下沉至此，非紧急操作不再占用首屏空间 -->
        <view class="clamp-secondary-controls clamp-control-card">
          <view class="clamp-period-row">
            <text class="clamp-period-label">记录周期 (秒)</text>
            <input class="clamp-period-input" type="digit" :value="_clampPeriodInput" @input="onClampPeriodInput" />
            <button class="clamp-btn clamp-btn-save" @click="saveClampPeriod">保存</button>
          </view>
          <view class="clamp-btn-row">
            <button class="clamp-btn clamp-btn-export" :disabled="clampDataPoints.length === 0" @click="exportClampData">
              导出数据
            </button>
            <button class="clamp-btn clamp-btn-clear-res" :disabled="clampMeterList.length === 0" @click="clampMeterResults = {}">
              清除结果
            </button>
            <button class="clamp-btn clamp-btn-clear" :disabled="clampDataPoints.length === 0" @click="clearClampData">
              清除曲线
            </button>
          </view>
        </view>

        <!-- 抓包日志（复用公共组件 packet-log，钳表区 400rpx 高度） -->
        <packet-log :manager="$bluetoothManager" height="400rpx" @filter-change="filterAAEnabled = $event" />

        <!-- 未连接提示 -->
        <view class="clamp-no-connect" v-if="!bleConnected">
          <text>未连接设备，请点击右上角连接</text>
        </view>
      </scroll-view>
    </view>

    <!-- 底部 Tab 栏（「蓝牙设置」已取消：连接改为顶栏胶囊 + 底部抽屉，不再占一个 Tab） -->
    <view class="custom-tab-bar">
      <view class="tab-item" :class="{ active: activeTab === 'network' || activeTab === 'meter' }" @click="activeTab = 'network'">
        <uni-icons type="compose" size="22" :color="(activeTab==='network'||activeTab==='meter')?'#e67e22':'#7f8c8d'"></uni-icons>
        <text class="tab-text">抄表配置</text>
      </view>
      <view class="tab-item" :class="{ active: activeTab === 'clamp' }" @click="activeTab = 'clamp'">
        <uni-icons type="locked" size="22" :color="activeTab==='clamp'?'#e74c3c':'#7f8c8d'"></uni-icons>
        <text class="tab-text">电流比对</text>
      </view>
      <view class="tab-item" :class="{ active: activeTab === 'params' }" @click="activeTab = 'params'">
        <uni-icons type="gear" size="22" :color="activeTab==='params'?'#16a085':'#7f8c8d'"></uni-icons>
        <text class="tab-text">参数配置</text>
      </view>
    </view>

    <!-- 蓝牙连接抽屉：内部原样装 ble-connect-panel，本页的额外需求仍用插槽表达
           ① 状态卡里显示信号 + 主控版本 → #card-extra
           ② 日志下方保留自定义 HEX 发送 → #below-log -->
    <ble-drawer
      ref="bleDrawer"
      title="连接反窃电设备"
      log-title="原始报文 (HEX)"
      log-empty-text="暂无报文"
      log-height="400rpx"
      @connect="onDrawerConnected"
      @disconnect="onDrawerDisconnected"
    >
      <template #card-extra>
        <text class="ble-rssi" v-if="bleRSSI">信号: {{ bleRSSI }}</text>
        <text class="ble-version" v-if="mcuVersion">主控版本: {{ mcuVersion }}</text>
      </template>

      <template #below-log>
        <view class="cmd-section">
          <input class="cmd-input" placeholder="十六进制, 例: 55 00 31 00 01 00 78" :value="customHexCmd" @input="onCustomHexInput" />
          <button class="cmd-send" @click="onSendCustomCmd">发送</button>
        </view>
      </template>
    </ble-drawer>
  </view>
</template>
<script>
// 蓝牙连接整块（含 bluetooth-window + ble-settings + 状态卡 + 日志 + 断开 + 0xFB 转发）
// ⚠️ 现在由 <ble-drawer> 内部装载（不再直接引用 ble-connect-panel，ref="blePanel" 已换成抽屉）
import PacketLog from '@/components/packet-log.vue';
import authCheck from '@/common/app-mixin.js';
// 「未连接拦截 + 连上自动继续」混入
import ensureConnectedMixin from '@/common/ensure-connected.js';
// ⚠️ 连接交互两件套必须在这里静态 import + 注册（写进混入的 components 不会被编译器登记）
import BleDrawer from '@/components/ble-drawer.vue';
import BleStatusChip from '@/components/ble-status-chip.vue';
import { exportTextToFile, exportTextToFileSync } from '@/common/log-export.js';
// 运行日志：本页关键业务节点（抄读/删档/侦听）记一条，出问题可直接导出 txt 定位
import { rtlog } from '@/common/runtime-log.js';
// SheetJS mini 版（CommonJS/UMD）：必须 default 导入 —— 具名导入会报 "read is not exported"
import XLSX from '@/common/xlsx.mini.js';
import { parseNodeInfo22, parseNodeInfo2A, parseNetworkInfo31 } from '@/common/parse-node-info.js';
import { extractAddressFromBarcode } from '@/common/meter-address.js';
// 频段档位表 / 0x33 数据域组帧 / 搜索超时保护 / 0x33 回执码表
// （与 net-manage.vue、network.vue 共用同一份逻辑）
import {
  getBandOptionLabels,
  getDefaultBandOptionIdx,
  getBandOptionLabel,
  buildBandScanData,
  getScanAckInfo,
  SCAN_POLL_INTERVAL_MS,
  SCAN_TIMEOUT_ROUNDS,
  SCAN_TIMEOUT_LABEL,
} from '@/common/net-band-scan.js';
// 0xF6 灯光控制：帧常量 / 数据域组帧 / 回执码表（与掌机 param-config.vue 共用）
// 本页用 buildFrame 自补 CS，故只用 buildLedCtrlData（数据域），不用 buildLedCtrlCmdBytes
import {
  LED_CTRL_FUNC,
  LED_CFG_ON,
  LED_CFG_OFF,
  LED_ACK_TIMEOUT_MS,
  buildLedCtrlData,
  getLedAckInfo,
} from '@/common/led-ctrl.js';
// 0x0F 电池电量读取：帧常量 / 数据域组帧 / 上行解析（与掌机页共用）
// 本页用 buildFrame 自补 CS，故只用 buildBatteryReadData（数据域）
import {
  BATTERY_FUNC,
  BATTERY_ACK_TIMEOUT_MS,
  buildBatteryReadData,
  parseBatteryInfo,
} from '@/common/battery-read.js';
import {
  MAX_METERS_PER_53,
  buildV2Frame,
  verifyV2Frame,
  parseMasterVersion,
  bytesToHexNoSpace,
  stripWakeupFE,
  ITEM_META,
  lookupMeta645,
  lookupMeta698,
  build645FullCmd as _build645FullCmd,
  build698FullCmd as _build698FullCmd,
  build53MultiCmd as _build53MultiCmd,
  parse698Response as _parse698ResponseFn,
  parseBCDToFloat645 as _parseBCDToFloat645,
  translate645Error as _translate645Error,
  parse645MeterFrame,
  extract645ThreePhase,
  format698ThreePhase,
  parse53SubPackets,
  parse698FrozenEnergy,
} from '@/common/meter-protocol.js';

// ========== 工具函数 ==========
function hexToBytes(hexStr) { const clean = hexStr.replace(/\s/g, ''); if (clean.length % 2 !== 0) return []; const bytes = []; for (let i = 0; i < clean.length; i += 2) bytes.push(parseInt(clean.substr(i, 2), 16)); return bytes; }
function bytesToHex(bytes) { return Array.from(bytes).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' '); }
function toSignedRSSI(byteVal) { return byteVal > 127 ? byteVal - 256 : byteVal; }

// ========== 钳表命令字典 ==========
const CLAMP_CMD_META = {
  readCurrent: { funcCode: 0x73, configBytes: [0x00], label: '读电流', desc: '请求钳表传感器返回当前线路电流(BCD, mA)' }
};

// BCD 解码: 3字节BCD → 十进制数值(单位mA)
// BCD编码规则: 每4bit存一个十进制数字，3字节存6位十进制数
// 例: bytes=[0x00,0x12,0x34] → val24=0x001234 → toString(16)="1234" → parseInt("1234",10)=1234mA
function decodeBCD3(bytes) {
  const val24 = ((bytes[0] << 16) | (bytes[1] << 8) | bytes[2]) >>> 0;
  const hexStr = val24.toString(16).toUpperCase();
  return parseInt(hexStr, 10);
}

export default {
  mixins: [authCheck, ensureConnectedMixin],
  components: {
    PacketLog,
    BleDrawer,
    BleStatusChip,
  },
  data() {
    return {
      // 落地 Tab 改为「抄表配置」：连接不再占一个 Tab，进页面直接干活
      activeTab: 'network',
      mainScrollTop: 0,      // 外层 scroll-view 受控滚动位置：切 Tab 时归零，强制原生组件重算坐标
      _archiveKey: 0,        // 内层 archive-scroll 的 key（现保持 0 恒定：v-show 常驻后 input/radio 不再重建，无需递增）
      _rowUidSeq: 0,         // 表格行稳定 key 自增序号
      bleConnected: false, isBtConnected: false,
      bleRSSI: '', mcuVersion: '', bleRssiTimer: null,
      customHexCmd: '',
      // 说明：bleDeviceName / bleDeviceMac / bleLogs / selectedDevice 已随「蓝牙连接区」
      //      整体迁到公共组件 components/ble-connect-panel.vue；
      //      showDeviceList / scanDevices / scanning 是**从未被置真/填充过**的死状态
      //      （扫描弹窗没有任何入口），一并删除。
      netList: [], netStatusText: '', querying: false,
      netScanning: false, scanRound: 0, scanTimer: null,
      // 频段搜索档位下标（bandOptions 的下标；末项恒为「全频段」）。
      // 真实初值在 onLoad 里按 scene 用 getDefaultBandOptionIdx() 设置，这里只占位。
      scanOptionIdx: 0,
      // 注意：selectedNetLabel 是 computed（见 computed 块），此处不再声明同名 data 字段，
      // 否则 data 那份会被 computed 覆盖成死字段，且对它赋值会静默失效。
      selectedNetIdx: -1, configuring: false, configResult: '',
      // 灯光控制 (0xF6)：协议无读状态功能项，故不维护「当前开关态」，只回显最近一次配置结果
      ledSending: false, ledResultOk: false, ledResultText: '', _ledTimer: null,
      // 电池电量读取 (0x0F)：上行为恒 3 字节，电压原样按 mV 翻译
      batteryReading: false, batteryPercentText: '', batteryVoltageText: '',
      deviceQuerying: false, // 一键查询设备信息（电池/版本/网络状态）的防抖标志
      batteryResultText: '', _batteryTimer: null,
      meterConfigTable: [], meterProtocol: '645', meterPhase: 'three',
      meterResultsMap: {}, activeActionBtn: '', meterLogs: [],
      _currentMeterReq: null, _pending645Phases: {}, _pendingEnergy: {},
      _pendingMeterQueue: null, _pendingMeterType: null, _tempPosEnergy: null,
      filterAAEnabled: true, // 页面级 AA 过滤开关（handleDeviceData 依赖，由电流比对 Tab 的 packet-log @filter-change 同步）
      nodeList: [], selectedNodes: [],
      ignoredMeterMacs: [], // 手动忽略的节点 MAC（非电表设备：CCO/路由/中继等），持久化，侦听时自动隐藏
      _nodeQueryForMeter: false,
      _listenTimer: null, _nodeSearchKeyword: '', _scrollTick: 0,
      _structureWarned: false, // 结构异常（侦听到节点但无合法电表号）一次性提示标志
      searchSpacerHeight: 0, // 检索聚焦期间的底部占位高度(px)，保证列表收缩后内容仍能撑起检索行贴顶
      _pending53Queue: null, _pending53Timer: null,
      _piidCounter: 0, _retryCount: 0, _retryTimer: null, _lastSentFrame: null,
      clampDeviceName: '', clampDeviceMac: '', clampRssi: '--', clampRssiVal: -100,
      clampCurrentValue: '0.000', clampPeriod: 5, _clampPeriodInput: 5,
      // 钳表 0x73 无回包告警：连续 N 次（见 _sendClampCurrent）无响应置 true，
      // 界面显示「钳表无回包」，避免用户把「线路电流 0 → 计量/损耗 --」误当成算法坏了
      clampNoResp: false, _clamp73Miss: 0,
      clampRecording: false, clampTimer: null, clampDataPoints: [], clampFirstIgnored: false,
      clampMeterDataPoints: [], // <-- 新增：用来存储计量电流散点
      clampCtx: null, clampRssiTimer: null,
      canvasNode: null, // 保存 2d 画布对象
      _canvasLogicalW: 0, _canvasLogicalH: 0,
      // canvas buffer size (pixels) — will be set after measuring rect and DPR
      // 初始化为 null，避免模板一开始把 canvas 的 width/height 设为 0
      canvasW: null, canvasH: null,
      // canvas display size (logical CSS pixels) for inline style binding
      canvasDisplayW: null, canvasDisplayH: null,
      _xTickLabels: ['0s','1s','2s','3s','4s'],
      // plot paddings used to align DOM X-axis with canvas plot area
      _plotLeftMargin: 0, _plotRightMargin: 0,
      clampMeterList: [], clampMeterResults: {},
      clampMeterValue: '--', clampLossValue: '--', clampLossWarning: false, clampSnapLine: '--',
      _clampMeterReading: false, _clampMeterPending53: null, _chartRetryCount: 0, _clampDrawTimer: null, _clampRenderTimer: null,
      // 全量抄读进度：总数 / 已回状态表 {addr:'ok'|'fail'} / 目标表集合 {addr:true} / 总超时句柄
      clampReadTotal: 0, _clampReadState: {}, _clampReadingSet: {}, _clampReadTimeout: null,
      // canvas 逻辑尺寸缓存：命中后跳过 boundingClientRect 查询，实现秒开 + 防采集卡顿
      _cachedWidth: null, _cachedHeight: null,
      statusBarHeight: 0,
      _pageVisible: true,
      // 场景标识：guowang(国网) / nanwang(南网)，由入口卡片 URL 参数 scene 传入
      scene: 'guowang',
    };
  },
  computed: {
    validMeterCount() {
      return this.meterConfigTable.filter(r => r.addr && r.addr.replace(/[^0-9A-Fa-f]/g, '').length === 12).length;
    },
    // 全量抄读进度：已回台数 / 失败台数（基于 _clampReadState 响应式对象）
    clampReadDone() { return Object.keys(this._clampReadState || {}).length; },
    clampReadFail() { return Object.values(this._clampReadState || {}).filter(v => v === 'fail').length; },
    // archive-scroll 必须是「确定高度」：小程序 scroll-view 竖向滚动不支持只给 max-height，
    // 否则内部原生 input 的高度基准错误，行内容会溢出容器并飘到底部。
    // 这里按行数算出精确高度（每行 102rpx 含边框），并封顶 600rpx。
    archiveScrollHeight() {
      const n = this.meterConfigTable.length;
      if (n === 0) return '160rpx';
      return Math.min(n * 102, 600) + 'rpx';
    },
    filteredNodes() {
      const kw = (this._nodeSearchKeyword || '').toUpperCase();
      return (this.nodeList || []).filter(n => !kw || n.mac.toUpperCase().includes(kw));
    },
    clampChartElapsed() {
      const pts = this.clampDataPoints;
      if (pts.length < 2) return 0;
      const parseT = t => { const m = t.match(/(\d+):(\d+):(\d+)$/); return m ? (+m[1]*3600 + +m[2]*60 + +m[3]) : 0; };
      return Math.max(1, parseT(pts[pts.length-1].time) - parseT(pts[0].time));
    },
    networkOptions(){
      return this.netList.map(n => this._formatNetLabel(n));
    },
    selectedNetLabel(){
      if(this.selectedNetIdx<0) return '';
      return this._formatNetLabel(this.netList[this.selectedNetIdx]);
    },
    // ── 频段搜索（0x33）档位 ──
    // 选项表由公共模块按 scene 生成：国网 5 项 / 南网 4 项，末项恒为「全频段」
    bandOptions(){
      return getBandOptionLabels(this.scene);
    },
    // 当前档位文案（下拉框右侧 + 搜索状态行共用）
    scanModeLabel(){
      return getBandOptionLabel(this.scene, this.scanOptionIdx);
    },
    isConnected() {
      const bm = this.$bluetoothManager; return bm && bm.getConnectionStatus().isConnected;
    },
    // 顶部标题：按 scene 显示国网/南网
    pageTitle() {
      return this.scene === 'nanwang' ? '反窃电-南网' : '反窃电-国网';
    },
  },
  onLoad(options) {
    this.scene = (options && options.scene === 'nanwang') ? 'nanwang' : 'guowang';
    // 频段下拉默认档位 = 全频段，保证首屏行为与改造前的「一键全频段搜索」一致
    this.scanOptionIdx = getDefaultBandOptionIdx(this.scene);
    try {
      const sysInfo = uni.getSystemInfoSync();
      this.statusBarHeight = sysInfo.statusBarHeight || 20;
      this._winHeight = sysInfo.windowHeight || 600; // 检索占位高度基准
    } catch (e) {
      this.statusBarHeight = 20;
      this._winHeight = 600;
    }
    this._globalBleHandler = (res) => { this.handleDeviceData(res); };
    uni.$on('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
    this._connStateHandler = (isConnected) => { this.isBtConnected = isConnected; this.bleConnected = isConnected; };
    if (this.$bluetoothManager) {
      this.$bluetoothManager.on('connectionStateChange', this._connStateHandler);
      this.checkConnection();
      this.loadMeterArchive();
      this._loadClampMeterList();
      this._loadIgnoredMacs();
    }
    // 静默重连上次用过的反窃电设备（12 小时内的记录），连上则顶栏胶囊直接变绿
    this.autoReconnect();
  },
  onShow() {
    this._pageVisible = true;
    this.checkConnection();
    this.isBtConnected = !!(this.$bluetoothManager && this.$bluetoothManager.getConnectionStatus().isConnected);
    this._loadClampMeterList();
    if (this.activeTab === 'clamp') {
      setTimeout(() => this.initCanvas(), 300);
    }
  },
  watch: { 
    activeTab: { 
      handler(val) { 
        // ★ 无论切到哪个 Tab，都先把外层 scroll-view 拉回顶部。
        // 原因：切离钳表页时外层滚动位置会被保留，而 v-if 重建的 input（原生组件）
        // 位置基准仍按旧滚动偏移计算 → 文本脱离输入框、飘到页面底部压住 Tab 栏。
        this._resetMainScroll();
        if (val === 'clamp') { 
          // 切回时清掉画布上下文与尺寸缓存，重新测量后绘制
          this.canvasNode = null;
          this.clampCtx = null;
          this._canvasLogicalW = 0;
          this._canvasLogicalH = 0;
          // ★ 钳表页现在多了一层 .clamp-fixed / .clamp-scroll 的 flex 布局，
          // 尺寸缓存必须失效并留足布局时间，否则会套用上一次的 width/height 画出空白图
          this._cachedWidth = null;
          this._cachedHeight = null;
          this._chartRetryCount = 0;
          setTimeout(() => { this.initCanvas(); this._loadClampMeterList(); }, 200); 
        } else { 
          // 切离清除定时器即可
          if (this._clampDrawTimer) { clearTimeout(this._clampDrawTimer); this._clampDrawTimer = null; }
          if (this._clampRenderTimer) { clearTimeout(this._clampRenderTimer); this._clampRenderTimer = null; }
          // 画布是 display:none 常驻；切离时清掉上下文与尺寸缓存，返回时重新测量重画
          this.canvasNode = null;
          this.clampCtx = null;
          this._canvasLogicalW = 0;
          this._canvasLogicalH = 0;
          this._chartRetryCount = 0;
          // 电表抄读任务不随切 Tab 中止：0x52/0x53 回包仍按 _clampMeterReading 走本页处理，
          // 超时兜底也保留；回到本 Tab 时结果已经写进表格。
        } 
        // ★ 电表侦听（0x22 每5s轮询）只在「抄表配置」Tab 有意义；
        //   切到其他 Tab（钳表页/参数配置）时自动停止，避免侦听帧持续占用蓝牙、
        //   干扰钳表页的 0x52/0x53 电表抄读。
        if (val !== 'network' && val !== 'meter') {
          this.stopListen();
        }
        // ★ 外层 main-content 与 clamp-page 改为 :style 控制 display（内联 display:none 覆盖 class 的 flex）。
        //   canvas（原生组件）不再随 v-if 销毁，只做 display:none 隐藏，
        //   从根上消灭「画图后原生层残留悬浮、盖住删除按钮」的问题。
        //   （v-show 会因 .clamp-page{display:flex} 覆盖 hidden 而失效 → 串页，故改用内联 :style）
      }, 
      flush: 'pre' 
    } 
  },
  // App 退到后台时不主动停任务：电流采样与电表抄读继续跑，回到前台再补画曲线。
  // 停止只在用户点「停止采集」或页面卸载时处理。
  onHide() { this._pageVisible = false; },
  onUnload() {
    this.stopAllTimers();
    if (this._globalBleHandler) uni.$off('GLOBAL_BLE_DATA_RECEIVED', this._globalBleHandler);
    if (this._connStateHandler && this.$bluetoothManager) this.$bluetoothManager.off('connectionStateChange', this._connStateHandler);
    if (this._retryTimer) { clearTimeout(this._retryTimer); this._retryTimer = null; }
    if (this._pending53Timer) { clearTimeout(this._pending53Timer); this._pending53Timer = null; }
    // 置空 canvas 上下文，防止销毁后残留绘制导致原生层悬浮
    this.clampCtx = null;
  },
  methods: {

    goToHub() { uni.navigateBack(); },
    // 顶栏胶囊 / 未连接横幅 → 打开底部连接抽屉
    openBleDrawer() { const d = this.$refs.bleDrawer; if (d && typeof d.open === 'function') d.open(); },
    checkConnection() { const bm = this.$bluetoothManager; if (!bm) return; const st = bm.getConnectionStatus(); this.isBtConnected = st.isConnected; this.bleConnected = st.isConnected; if(st.isConnected){if(!this.bleRssiTimer)this.startRssiTimer();}else{this.stopRssiTimer();} },
    startRssiTimer() { if(!this.bleRssiTimer)this.bleRssiTimer=setInterval(()=>this.updateRSSI(),3000); },
    stopRssiTimer() { if(this.bleRssiTimer){clearInterval(this.bleRssiTimer);this.bleRssiTimer=null;} },
    async updateRSSI() { const bm=this.$bluetoothManager; if(!bm||!bm.getConnectionStatus().isConnected)return; try{const r=await uni.getBLEDeviceRSSI({deviceId:bm.getConnectionStatus().connectedDevice});this.bleRSSI=r.RSSI+'dBm';}catch(e){} },
    stopAllTimers() { this.stopRssiTimer();this.stopFullScan();this.stopClampRecording(false);this.stopClampRssiTimer();this._clampMeterReading=false;this._clampMeterPending53=null;if(this._clampReadTimeout){clearTimeout(this._clampReadTimeout);this._clampReadTimeout=null;}if(this._listenTimer){clearInterval(this._listenTimer);this._listenTimer=null;}if(this._pending53Timer){clearTimeout(this._pending53Timer);this._pending53Timer=null;}if(this._retryTimer){clearTimeout(this._retryTimer);this._retryTimer=null;}if(this._clampDrawTimer){clearTimeout(this._clampDrawTimer);this._clampDrawTimer=null;}if(this._clampRenderTimer){clearTimeout(this._clampRenderTimer);this._clampRenderTimer=null;}if(this._ledTimer){clearTimeout(this._ledTimer);this._ledTimer=null;}if(this._batteryTimer){clearTimeout(this._batteryTimer);this._batteryTimer=null;} },
    async _sendCmd(bytes) { const bm=this.$bluetoothManager;if(!bm||!bm.getConnectionStatus().isConnected)return;const did=bm.getConnectionStatus().connectedDevice;if(!did)return;this._lastSentFrame=bytes;try{const hs=Array.from(bytes).map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join(' ');await bm.sendCommandToDevice(did,hs,{silent:true});}catch(e){console.error(e);} },
    // ⚠️ 0xFB（蓝牙重命名结果）的转发已由公共蓝牙面板 ble-connect-panel.vue 内部完成，
    //    本页不再持有 $refs.bleSettings，故这里不再分支处理 0xFB
    handleDeviceData(res) {
      const hs = res.hexString ? res.hexString.replace(/\s/g, '').toUpperCase() : '';
      if (!hs) return;
      if (this.filterAAEnabled && hs.substr(0, 2) !== 'AA') return;
      const bytes = [];
      for (let i = 0; i < hs.length; i += 2) bytes.push(parseInt(hs.substr(i, 2), 16));
      // ★ 严格校验：长度自洽 + CS。管理器提帧层已验过一次，这里是第二道闸——
      //   防全局广播的其他来源（调试页/旧路径）把未校验帧直接喂进来。
      //   不验 CS 的代价：其他功能码的数据帧错位后可被当成 0x22 解析出假电表（现场已复现）。
      const v = verifyV2Frame(bytes);
      if (!v.ok) {
        console.warn('[收帧校验] 拒绝帧(' + v.reason + '):', hs.substr(0, 80));
        if (v.funcCode === 0x22 || v.funcCode === 0x2A) {
          this.addMeterLog('[0x' + v.funcCode.toString(16).toUpperCase() + '] 帧校验失败(' + v.reason + ')，已丢弃', true);
        }
        return;
      }
      const funcCode = v.funcCode, dataLen = v.dataLen, data = bytes.slice(5, 5 + dataLen);
      if (funcCode === 0x96) this.handleMasterVersion(data);
      else if (funcCode === 0x0A) this.handleClockRead(data);
      else if (funcCode === 0x31) this.handleQueryResponse(data, dataLen);
      else if (funcCode === 0x32) this.handleConfigNetwork(data);
      else if (funcCode === 0x33) this.handleScanAck(data);
      else if (funcCode === 0xF6) this.handleLedCtrl(data);
      else if (funcCode === 0x0F) this.handleBatteryInfo(data);
      else if (funcCode === 0x37) this.handleCurrentNetwork(data);
      else if (funcCode === 0x22) { this._nodeQueryForMeter = false; this.handleMeterNodeInfo(data, false); }
      else if (funcCode === 0x2A) { this.handleMeterNodeInfo(data, true); }
      else if (funcCode === 0x52) { if (this._clampMeterReading) this._handleClampMeter52(data); else this.parseMeterResponseSmart(hs, data); }
      else if (funcCode === 0x53) { if (this._clampMeterReading) this._handleClampMeter53(data); else this.parse53Response(data); }
      else if (funcCode === 0x73) this.onReceiveClampData(data);
    },
    // 连接成功后：刷新连接态（版本查询改为手动点击，不再连接后自动查）
    onBleConnected() { this.checkConnection(); },
    // 断开后刷新连接态
    onBleDisconnected() { this.checkConnection(); },
    async queryMasterVersion() { this._sendCmd(buildV2Frame(0x96,[0x00])); },
    async queryCurrentNetworkStatus() { this._sendCmd(buildV2Frame(0x37,[0x00])); },
    // 设备信息一键查询：串发 0x0F 电池 / 0x96 版本 / 0x31 网络状态（均为既有指令，间隔发送避免蓝牙缓冲拥塞）
    queryAllDeviceInfo() {
      if (!this.bleConnected || this.deviceQuerying) return;
      this.deviceQuerying = true;
      this.readBattery();
      setTimeout(() => this.queryMasterVersion(), 400);
      setTimeout(() => this.queryNetworkStatus(), 800);
      setTimeout(() => { this.deviceQuerying = false; }, 3500);
    },
    onCustomHexInput(e) { this.customHexCmd=e.detail.value; },
    async onSendCustomCmd() { const bytes=hexToBytes(this.customHexCmd);if(bytes.length===0)return;this.addBleLog('SEND',this.customHexCmd);await this._sendCmd(bytes); },
    // 本页自己的事件（如时钟读取成功 / 自定义发送）也想进那块日志 → 转调抽屉内部面板的 addLog
    addBleLog(dir,dataStr,isError) { const p=this.$refs.bleDrawer; if(p&&typeof p.addLog==='function')p.addLog(dir,dataStr,isError); },
    handleMasterVersion(data){this.mcuVersion=parseMasterVersion(data);},
    handleClockRead(data){this.addBleLog('系统','时钟读取成功');},
    handleTfCardSetting(data){},
    handleListenNodeSetting(data){},
    handleTfCardSwitch(data,type){},

    // ========== 网络管理 ==========
    async queryNetworkStatus(){this.querying=true;this.netStatusText='';this._sendCmd(buildV2Frame(0x31,[0x00]));setTimeout(()=>{this.querying=false;},3000);},
    handleQueryResponse(data,dataLen){if(dataLen<2)return;const {networks,meta}=parseNetworkInfo31(data,this.scene);const queryStatus=meta.queryStatus;const networkCount=meta.networkCount;if(networkCount===0||networkCount>16){if(!this.netScanning)this.netStatusText='搜索状态: '+(queryStatus===0x00?'搜索中':queryStatus===0x01?'无网络':queryStatus===0x02?'有网络':('未知('+queryStatus+')'));return;}if(this.netScanning){const macMap=new Map(this.netList.map(n=>[n.ccoMac,n]));networks.forEach(n=>{macMap.set(n.ccoMac,n);});this.netList=[...macMap.values()].sort((a,b)=>b.rssiRaw-a.rssiRaw);}else{const statusMap={0x00:'搜索中',0x01:'无网络',0x02:'有网络'};const statusDesc=statusMap[queryStatus]||('未知('+queryStatus+')');let text='搜索状态: '+statusDesc+' | 找到 '+networkCount+' 个网络';for(let i=0;i<Math.min(networks.length,3);i++){const n=networks[i];text+='\n'+(i+1)+'. MAC:'+n.ccoMacFormatted+' RSSI:'+n.rssiRaw+' 频段:'+n.freqBand;}if(networkCount>3)text+='\n... 共'+networkCount+'个';this.netStatusText=text;}this.querying=false;},
    /**
     * 启动频段搜索（0x33）
     * 数据域由 common/net-band-scan.js 按 scene + 档位下标生成：
     *   全频段   → [00]      （国网/南网一致）
     *   单频段 N → [01, N]   （国网 N=0..3，南网 N=0..2）
     * 上行 0x33 恒为 [00]=正在搜索，故页面侧无需分支，结果一律靠 0x31 轮询取。
     */
    async startFullScan() {
      this.netScanning = true;
      this.scanRound = 0;
      this.netList = [];
      this.selectedNetIdx = -1;

      this.addMeterLog('[0x33] 启动频段搜索: ' + this.scanModeLabel);
      this._sendCmd(buildV2Frame(0x33, buildBandScanData(this.scene, this.scanOptionIdx)));

      // 1 秒后开始每 SCAN_POLL_INTERVAL_MS 轮询 0x31（0x33 只负责启动，结果全靠 0x31 拿）
      // 超时上限 SCAN_TIMEOUT_ROUNDS × SCAN_POLL_INTERVAL_MS = 180s（常量见 common/net-band-scan.js）
      setTimeout(() => {
        if (!this.netScanning) return;
        this.scanTimer = setInterval(() => {
          if (!this.netScanning) { this.stopFullScan(); return; }
          this.scanRound++;
          if (this.scanRound > SCAN_TIMEOUT_ROUNDS) {
            this.stopFullScan();
            uni.showToast({ title: '搜索超时(' + SCAN_TIMEOUT_LABEL + ')', icon: 'none' });
            return;
          }
          this._sendCmd(buildV2Frame(0x31, [0x00]));
        }, SCAN_POLL_INTERVAL_MS);
      }, 1000);
    },
    stopFullScan(){this.netScanning=false;if(this.scanTimer){clearInterval(this.scanTimer);this.scanTimer=null;}},
    // 频段下拉选择：方案A 只更新档位；若想改成"选完即搜"，在此末尾追加 this.startFullScan() 即可
    onBandSelect(e){ this.scanOptionIdx = Number(e.detail.value); },
    // selectedNetLabel 是 computed，会随 selectedNetIdx 自动更新，这里只存下标。
    // ⚠️ 不能对它本身赋值：computed 是只读的，赋值会被静默忽略（Vue3 仅告警）。
    onNetworkSelect(e){ this.selectedNetIdx = Number(e.detail.value); },
    // 网络条目统一文案：MAC + 信号 + 频段（networkOptions / selectedNetLabel 共用，避免两份重复拼接）
    _formatNetLabel(n){
      if(!n) return '';
      return (n.ccoMacFormatted || n.ccoMac) + ' 信号:' + n.rssiRaw + ' 频段:' + n.freqBand;
    },
    async configNetwork(){if(this.selectedNetIdx<0||!this.netList[this.selectedNetIdx])return;const net=this.netList[this.selectedNetIdx];this.configuring=true;this.configResult='';const nidBytes=[];for(let i=0;i<net.nid.length;i+=2){const b=parseInt(net.nid.substr(i,2),16);if(isNaN(b))return;nidBytes.push(b);}const macBytes=[];for(let i=0;i<net.ccoMac.length;i+=2){const b=parseInt(net.ccoMac.substr(i,2),16);if(isNaN(b))return;macBytes.push(b);}const data=[...nidBytes,net.seqNo||0x00,...macBytes,net.snr!==undefined?net.snr:0x00,net.rssiRaw!==undefined?net.rssiRaw:0x00,net.modType!==undefined?net.modType:0x00,net.channel!==undefined?net.channel:0x00,net.freqBand!==undefined?net.freqBand:0x00];await this._sendCmd(buildV2Frame(0x32,data));},
    handleConfigNetwork(data){this.configuring=false;this.configResult='入网配置成功';},
    handleCurrentNetwork(data){if(data.length<2)return;const connected=data[0]===0x01;const nid=data.length>=3?((data[1]<<8)|data[2]).toString(16).toUpperCase().padStart(4,'0'):'--';this.netStatusText=connected?'当前已连接 NID='+nid:'当前未连接';this.querying=false;},
    /**
     * 0x33 频段搜索回执（上行数据域 1 字节）
     * 0x00=正在搜索 → 设备已受理，继续 0x31 轮询取结果；
     * 其余（FF 参数错误 / FE 载波初始化 / FD 扫描繁忙 / FC 频段切换繁忙 / FB 频段非法）
     * → 设备已明确拒绝本次搜索，必须【立刻停轮询】，否则白等满 180s。
     * 码表与分类见 common/net-band-scan.js 的 SCAN_ACK_CODES / getScanAckInfo。
     * ⚠️ 失败时不重置 scanOptionIdx，让用户自己看到当时选的是哪个档位。
     */
    handleScanAck(data){
      if(!data||data.length<1)return;
      const ack=getScanAckInfo(data[0]);
      if(ack.ok){ this.addMeterLog('[0x33] '+ack.text); return; }
      this.addMeterLog('[0x33] '+ack.text+ack.hint, true);
      this.stopFullScan();                                   // 停 0x31 轮询（本页无保险丝，停这一处即可）
      uni.showToast({ title: ack.text, icon: 'none' });
    },

    // ========== 灯光控制 (0xF6) ==========
    // 模板入口：Options API 的 import 不会暴露给 template，故包一层，
    // 避免 0x00/0x01 魔数散落到模板里
    ledAllOn() { this.setLedLight(LED_CFG_ON); },
    ledAllOff() { this.setLedLight(LED_CFG_OFF); },
    /**
     * 下发全局灯光配置（内部方法，由 ledAllOn / ledAllOff 调用）
     * 数据域/常量/回执码表全部来自 common/led-ctrl.js；
     * 本页发送器 buildFrame 自补 CS，故只取数据域 buildLedCtrlData。
     * @param {number} cfg LED_CFG_ON / LED_CFG_OFF
     */
    async setLedLight(cfg) {
      if (!this.bleConnected || this.ledSending) return;
      this.ledSending = true;
      this.ledResultOk = false;
      this.ledResultText = '';
      const data = buildLedCtrlData(cfg);
      this.addMeterLog('[0xF6] 下发灯光配置: ' + (data[1] === LED_CFG_ON ? '开启所有灯光' : '关闭所有灯光'));
      await this._sendCmd(buildV2Frame(LED_CTRL_FUNC, data));
      // 回执保险丝：设备无响应时必须解锁按钮，否则两个按钮会永久置灰
      if (this._ledTimer) clearTimeout(this._ledTimer);
      this._ledTimer = setTimeout(() => {
        this._ledTimer = null;
        if (!this.ledSending) return;
        this.ledSending = false;
        this.ledResultText = '未收到设备回执';
      }, LED_ACK_TIMEOUT_MS);
    },
    /**
     * 0xF6 回执（上行数据域 1 字节：0x01 配置成功 / 0xFF 参数错误）
     * ⚠️ 协议没有读状态功能项，这里【不记录开关态】，只回显本次结果。
     */
    handleLedCtrl(data) {
      if (this._ledTimer) { clearTimeout(this._ledTimer); this._ledTimer = null; }
      this.ledSending = false;
      const ack = getLedAckInfo((data && data.length >= 1) ? data[0] : -1);
      this.ledResultOk = ack.ok;
      this.ledResultText = ack.ok ? '' : ack.text;
      this.addMeterLog('[0xF6] ' + ack.text, !ack.ok);
      if (ack.ok) uni.showToast({ title: '灯光配置成功', icon: 'success' });
    },

    // ========== 电池电量读取 (0x0F) ==========
    /**
     * 读取掌机电池电量与电压
     * 数据域/常量/解析全部来自 common/battery-read.js；
     * 本页发送器 buildFrame 自补 CS，故只取数据域 buildBatteryReadData。
     */
    async readBattery() {
      if (!this.bleConnected || this.batteryReading) return;
      this.batteryReading = true;
      this.batteryPercentText = '';
      this.batteryVoltageText = '';
      this.batteryResultText = '';
      this.addMeterLog('[0x0F] 读取电池电量');
      await this._sendCmd(buildV2Frame(BATTERY_FUNC, buildBatteryReadData()));
      // 回执保险丝：设备无响应时必须解锁按钮，否则按钮永久置灰
      if (this._batteryTimer) clearTimeout(this._batteryTimer);
      this._batteryTimer = setTimeout(() => {
        this._batteryTimer = null;
        if (!this.batteryReading) return;
        this.batteryReading = false;
        this.batteryResultText = '未收到设备回执';
      }, BATTERY_ACK_TIMEOUT_MS);
    },
    /**
     * 0x0F 回执（上行数据域恒 3 字节：电量百分比 + 电压 mV 高位在前）
     * ⚠️ 电压按收到的字节原样翻译，不做「0 视为无效 / 上限合理性」判断。
     */
    handleBatteryInfo(data) {
      if (this._batteryTimer) { clearTimeout(this._batteryTimer); this._batteryTimer = null; }
      this.batteryReading = false;
      const r = parseBatteryInfo(data);
      this.batteryPercentText = r.percentText;
      this.batteryVoltageText = r.voltageText;
      this.batteryResultText = r.warnText;
      this.addMeterLog('[0x0F] 电量 ' + (r.percentText || '--') + ' / 电压 ' + (r.voltageText || '--') + (r.rawHex ? ' [' + r.rawHex + ']' : ''), !!r.warnText);
    },

    // ========== 钳表监测 ==========
    // 统一组帧: 根据字典 key 查找→调用 buildFrame
    _buildClampCmd(key) {
      const cmd = CLAMP_CMD_META[key];
      if (!cmd) return null;
      return buildV2Frame(cmd.funcCode, cmd.configBytes);
    },

    // 帧路由入口: 来自 handleDeviceData 的 0x73 响应分发
    onReceiveClampData(data) {
      if (data.length < 4) return;
      // 收到钳表回包 → 清掉「无回包」告警与连续计数
      this._clamp73Miss = 0;
      if (this.clampNoResp) { this.clampNoResp = false; rtlog('BIZ', '钳表 0x73 恢复回包'); }
      const status = data[0];
      const bcdBytes = data.slice(1, 4);
      const parsed = this._parseClampCurrent(status, bcdBytes);

      // 始终刷新大字卡
      if (parsed.success) {
        this.clampCurrentValue = parsed.currentA.toFixed(3);
      }

      // 采集中才追加数据点
      if (!this.clampRecording || !parsed.success) return;

      // 首点丢弃: 硬件上电首次可能返回0，丢弃直到收到首个非零
      if (!this.clampFirstIgnored) {
        if (parsed.currentA === 0) return;
        this.clampFirstIgnored = true;
      }

      const now = new Date();
      const timeStr = now.getFullYear() + '-' + (now.getMonth() + 1) + '-' + now.getDate() + ' ' +
        now.getHours() + ':' + now.getMinutes() + ':' + now.getSeconds();

      let pts = [...this.clampDataPoints, { time: timeStr, current: parsed.currentA }];
      if (pts.length > 60) pts = pts.slice(-60);
      this.clampDataPoints = pts;
      console.log('[Clamp] onReceiveClampData -> dataPoint added, tab=', this.activeTab, 'total=', this.clampDataPoints.length, 'current=', parsed.currentA);
      if (this.activeTab === 'clamp') this.drawChart();
    },

    // BCD 解码 + 状态校验: status(1B) + BCD(3B) → {success, currentMa, currentA}
    _parseClampCurrent(status, bcdBytes) {
      if (status !== 0x01) {
        const errMsg = status === 0xFF ? '抄读失败(0xFF)' : '未知状态(0x' + status.toString(16) + ')';
        return { success: false, error: errMsg };
      }
      if (bcdBytes.length < 3) {
        return { success: false, error: 'BCD数据长度不足' };
      }
      const currentMa = decodeBCD3(bcdBytes);
      const currentA = currentMa / 1000;
      if (currentMa < 0 || currentMa > 500000) {
        return { success: false, error: '电流值异常: ' + currentMa + 'mA' };
      }
      return { success: true, currentMa, currentA };
    },

    // ========== 窃电分析: 计量电流组合算法 ==========
    // 从 clampMeterResults 中计算最接近线路电流的组合值
    _calcMeterCurrent() {
      this.clampSnapLine = this.clampCurrentValue;  // 快照当前线路电流
      const lineStr = this.clampCurrentValue;
      const lineVal = parseFloat(lineStr);
      if (isNaN(lineVal) || lineVal === 0) {
        this.clampMeterValue = '--';
        this.clampLossValue = '--';
        this.clampLossWarning = false;
        return;
      }

      // 收集每表的有效相位值 (已抄读且为数字的)
      // ★ 只统计「当前档案」内的表：clampMeterResults 可能残留已删表的历史抄读值，
      //   若按缓存全量遍历，删除档案后计量电流仍会把被删表算进去（表现为删除后电流不变）。
      const activeAddrs = new Set(
        (this.clampMeterList || []).map(m => (m.addr || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase())
      );
      const meterPhases = [];
      for (const addr of Object.keys(this.clampMeterResults)) {
        if (!activeAddrs.has(addr)) continue;   // 已删表残留 → 跳过，不参与组合
        const r = this.clampMeterResults[addr];
        const phases = [];
        [r.ia, r.ib, r.ic].forEach(v => {
          const n = parseFloat(v);
          if (!isNaN(n)) phases.push(n);
        });
        if (phases.length > 0) meterPhases.push(phases);
      }

      if (meterPhases.length === 0) {
        this.clampMeterValue = '--';
        this.clampLossValue = '--';
        this.clampLossWarning = false;
        return;
      }

      // 生成所有「子集 × 相位」组合求和
      // 语义：每块表要么不参与、要么只贡献其中一个相位（同一块表的两相不会同时参与，
      //       由「每表只被外层遍历一次 + 内层一次只加一个值」的结构天然保证）。
      // 候选数 = ∏(每表相位数 + 1)，靠单调剪枝 + 去重压回可执行规模。
      // 剪枝上界 = 2 × 线路电流：0（全不参与）恒为候选，故最优解的差值必 ≤ lineVal，
      // 即 best ≤ 2 × lineVal —— 该上界不会剪掉任何可能成为最优的候选。
      const upper = lineVal * 2;
      const quant = (v) => Math.round(v * 1000) / 1000;  // 输入本就是 3 位小数，量化以消除浮点噪声
      let sums = [0];
      for (const phases of meterPhases) {
        const next = [];
        for (const a of sums) {
          next.push(a);                                  // 本表不参与
          for (const b of phases) {                      // 本表参与，取其中一相
            const s = quant(a + b);
            if (s <= upper) next.push(s);                // 电流非负、加法单调 → 超界分支的超集必然也超界
          }
        }
        sums = Array.from(new Set(next));                // 多表同值 / 全 0 场景不再重复膨胀
      }

      // 找到最接近线路电流的和
      let best = sums[0];
      let bestDiff = Math.abs(best - lineVal);
      for (let i = 1; i < sums.length; i++) {
        const diff = Math.abs(sums[i] - lineVal);
        if (diff < bestDiff) { bestDiff = diff; best = sums[i]; }
      }

      const loss = lineVal - best;
      this.clampMeterValue = best.toFixed(3);
      this.clampLossValue = loss.toFixed(3);  // loss 为负即"计量电流大于线路电流"，保留负号
      // 损耗超过 ±10% 红色预警
      this.clampLossWarning = Math.abs(loss / lineVal) * 100 > 10;

      // ==== 下面为新增：将计量电流加入点抄散点记录 ====
      const now = new Date();
      const timeStr = now.getFullYear() + '-' + (now.getMonth() + 1) + '-' + now.getDate() + ' ' +
        now.getHours() + ':' + now.getMinutes() + ':' + now.getSeconds();

      this.clampMeterDataPoints.push({ time: timeStr, current: best });
      if (this.activeTab === 'clamp') this.drawChart(); // 触发重绘，立马打上绿点
    },

    // 采集开关: 检查连接��切换
    toggleClampRecording() {
      const bm = this.$bluetoothManager;
      if (!bm || !bm.getConnectionStatus().isConnected) {
        uni.showToast({ title: '设备未连接', icon: 'none' });
        return;
      }
      if (this.clampRecording) {
        this.stopClampRecording();
      } else {
        this._beginClampRecording();
      }
    },

    // 已有采样点时让用户选「继续」还是「重新开始」，避免一按开始就把原数据覆盖
    _beginClampRecording() {
      if (this.clampDataPoints.length === 0) {
        this.startClampRecording(true);
        return;
      }
      const n = this.clampDataPoints.length;
      uni.showActionSheet({
        itemList: ['继续采集（保留 ' + n + ' 个点）', '重新开始（清空已有数据）'],
        success: (res) => {
          if (res.tapIndex === 0) this.startClampRecording(false);
          else if (res.tapIndex === 1) this.startClampRecording(true);
        }
      });
    },

    // 开始采集: reset=true 重开（清旧数据），reset=false 追加到已有曲线
    startClampRecording(reset = true) {
      if (reset) {
        this.clampDataPoints = [];
        this.clampFirstIgnored = false;
        this.clampCurrentValue = '0.000';
        this.clampSnapLine = '--'; this.clampMeterValue = '--'; this.clampLossValue = '--'; this.clampLossWarning = false;
        this.clampMeterDataPoints = [];
      }
      console.log('[Clamp] startClampRecording ->', reset ? 'reset' : 'continue', 'tab=', this.activeTab, 'points=', this.clampDataPoints.length);
      this.drawChart();
      this.startClampRssiTimer();
      this._sendClampCurrent();
      if (this.clampTimer) clearInterval(this.clampTimer);
      const periodMs = this.clampPeriod * 1000;
      this.clampTimer = setInterval(() => { this._sendClampCurrent(); }, periodMs);
      this.clampRecording = true;
      uni.showToast({ title: (reset ? '开始采集' : '继续采集') + '(间隔' + this.clampPeriod + 's)', icon: 'success' });
    },

    // 停止采集: 清定时器→弹窗导出选项
    // showExportPrompt=false 用于页面卸载/异常清理，只停计时器不弹框。
    stopClampRecording(showExportPrompt = true) {
      this.clampRecording = false;
      if (this.clampTimer) { clearInterval(this.clampTimer); this.clampTimer = null; }
      this.stopClampRssiTimer();
      if (showExportPrompt && this.clampDataPoints.length > 0) {
        uni.showModal({
          title: '数据导出',
          content: '共采集 ' + this.clampDataPoints.length + ' 个数据点，是否导出？',
          confirmText: '导出',
          cancelText: '取消',
          success: (res) => {
            if (res.confirm) this.exportClampData(true);
          }
        });
      }
    },

    // 清除折线图数据: 仅由"清除曲线"按钮触发，切屏不触发
    clearClampData() {
      this.clampDataPoints = [];
      this.clampFirstIgnored = false;
      this.clampCurrentValue = '0.000';
      this.clampSnapLine = '--'; 
      this.clampMeterValue = '--'; 
      this.clampLossValue = '--'; 
      this.clampLossWarning = false;
      this.clampMeterDataPoints = []; // <-- 新增
      
      this.drawChart();
      uni.showToast({ title: '曲线已清除，下次将重新开始', icon: 'none' });
    },

    // 发送读电流命令: 通过字典组帧→sendCmd
    async _sendClampCurrent() {
      // ★ 抄读期间让出通道：0x53 多表抄读现场要 ~5s（日志实测 13:39:01 发帧 → 13:39:06 回包），
      //   期间若穿插 0x73，会与 0x53 的回包在同一通道上交错，轻则延迟重则丢包。
      //   采集是周期性的，跳过一个周期对曲线几乎无影响，但能让抄读稳得多。
      if (this._clampMeterReading) {
        rtlog('BLE', '跳过 0x73 读电流（电表抄读中，让出通道）');
        return;
      }
      const frame = this._buildClampCmd('readCurrent');
      if (!frame) { console.error('[Clamp] 组帧失败'); return; }
      // 连续 N 次发 0x73 都没回包 → 界面明确告警（现场实测：设备 153 次发送 0 次回包，
      // 线路电流一直是 0，计量/损耗因缺基准显示 "--"，用户完全看不出是钳表没响应）
      this._clamp73Miss = (this._clamp73Miss || 0) + 1;
      if (this._clamp73Miss >= 3 && !this.clampNoResp) {
        this.clampNoResp = true;
        rtlog('ERR', `钳表 0x73 连续 ${this._clamp73Miss} 次无回包，线路电流不可用`);
      }
      try {
        await this._sendCmd(frame);
      } catch (err) {
        console.error('[Clamp] 发送读电流失败', err);
        this.stopClampRecording(false);
        uni.showToast({ title: '发送失败，已停止采集', icon: 'none' });
      }
    },

    // 周期输入缓存: 不直接生效, 等点击保存
    onClampPeriodInput(e) {
      let val = parseFloat(e.detail.value);
      if (isNaN(val) || val < 1) val = 1;
      this._clampPeriodInput = val;
    },

    // 保存周期: 校验 → 更新 clampPeriod → 重启定时器
    saveClampPeriod() {
      this.clampPeriod = this._clampPeriodInput;
      uni.showToast({ title: '周期已更新', icon: 'success', duration: 1000 });
      if (this.clampRecording) {
        if (this.clampTimer) { clearInterval(this.clampTimer); this.clampTimer = null; }
        this._sendClampCurrent();
        this.clampTimer = setInterval(() => { this._sendClampCurrent(); }, this.clampPeriod * 1000);
      }
    },

    // 钳表曲线 CSV 文本（导出 / 仅保存 两处共用，避免各拼一遍）
    // 前置 \uFEFF(BOM)：不加的话 Excel 打开会把中文表头显示成乱码
    _buildClampCsvText() {
      const clampName = this.clampDeviceName || this.clampDeviceMac || 'Unknown';
      const header = '钳表名称,时间,电流(A)\n';
      const rows = this.clampDataPoints.map(p => clampName + ',' + p.time + ',' + p.current.toFixed(3)).join('\n');
      return '\uFEFF' + header + rows;
    },

    // 导出CSV文件 + 可选的微信分享
    // 写文件 / 转发 / 回落剪贴板 统一走公共模块 common/log-export.js
    exportClampData(share = true) {
      if (this.clampDataPoints.length === 0) {
        uni.showToast({ title: '无数据可导出', icon: 'none' });
        return;
      }
      exportTextToFile(this._buildClampCsvText(), null, {
        mode: share ? 'share' : 'save',
        baseName: '钳表数据',
        ext: 'csv',
        shareSuccessText: '分享成功',
        previewSuccessText: '文件已生成',
        shareFailText: '已保存到本地',
        saveText: '已保存到本地',
        clipboardSuccessText: '已复制到剪贴板',
        failText: '导出失败'
      });
    },

    // 仅保存CSV到本地
    saveClampToLocal() {
      if (this.clampDataPoints.length === 0) return;
      exportTextToFile(this._buildClampCsvText(), null, {
        mode: 'save',
        baseName: '钳表数据',
        ext: 'csv',
        saveText: '已保存到本地',
        clipboardSuccessText: '已复制到剪贴板',
        failText: '保存失败'
      });
    },

    // 钳表独立 RSSI 轮询(2s间隔)
    startClampRssiTimer() {
      if (this.clampRssiTimer) return;
      this.updateClampRSSI();
      this.clampRssiTimer = setInterval(() => this.updateClampRSSI(), 2000);
    },

    stopClampRssiTimer() {
      if (this.clampRssiTimer) { clearInterval(this.clampRssiTimer); this.clampRssiTimer = null; }
    },

    async updateClampRSSI() {
      const bm = this.$bluetoothManager;
      if (!bm || !bm.getConnectionStatus().isConnected) return;
      try {
        const r = await uni.getBLEDeviceRSSI({ deviceId: bm.getConnectionStatus().connectedDevice });
        this.clampRssi = r.RSSI + 'dBm';
        this.clampRssiVal = r.RSSI;
        this.clampDeviceName = bm.getConnectionStatus().connectedDeviceName || '';
        this.clampDeviceMac = bm.getConnectionStatus().connectedDevice || '';
      } catch (e) { /* 静默处理 */ }
    },

    // ── Canvas 初始化 ──
    initCanvas() {
      // 首次进入或切回钳表 Tab 时触发一次绘制
      this.drawChart();
    },

// ── 主绘制函数 ──
    // ── 主绘制函数 ──
    drawChart(dataPoints) {
      if (this.activeTab !== 'clamp' || this._pageVisible === false) return;
      const rawPts = Array.isArray(dataPoints) ? dataPoints : (this.clampDataPoints || []);
      const rawMeterPts = this.clampMeterDataPoints || []; // 取出计量点

      let parsedPts = [];
      let parsedMeterPts = [];
      let maxElapsed = 0;

      if (rawPts.length > 0) {
        const startTime = new Date(rawPts[0].time.replace(/-/g, '/')).getTime();
        parsedPts = rawPts.map(p => {
          const t = new Date(p.time.replace(/-/g, '/')).getTime();
          return { ...p, elapsed: Math.max(0, (t - startTime) / 1000) };
        });

        // 解析计量点的时间流逝
        parsedMeterPts = rawMeterPts.map(p => {
          const t = new Date(p.time.replace(/-/g, '/')).getTime();
          return { ...p, elapsed: (t - startTime) / 1000 };
        }).filter(p => p.elapsed >= 0); // 只显示与当前折线同时期的点

        maxElapsed = parsedPts[parsedPts.length - 1].elapsed;
        // 保证X轴也能包裹住刚点抄的绿点
        if (parsedMeterPts.length > 0) {
          const maxMeterElapsed = Math.max(...parsedMeterPts.map(p => p.elapsed));
          if (maxMeterElapsed > maxElapsed) maxElapsed = maxMeterElapsed;
        }
      }

      const period = this.clampPeriod || 1;
      let totalSpanSec = Math.max(4 * period, maxElapsed);
      totalSpanSec = Math.ceil(totalSpanSec / 4) * 4;

      const xLabels = [];
      for (let i = 0; i <= 4; i++) {
        xLabels.push(((i / 4) * totalSpanSec) + 's');
      }

      // 取消尚未执行的旧渲染，避免定时器叠加
      if (this._clampRenderTimer) { clearTimeout(this._clampRenderTimer); this._clampRenderTimer = null; }
      // 延迟一拍，等 v-show 切换后的布局完成
      this._clampRenderTimer = setTimeout(() => {
        this._clampRenderTimer = null;
        this._renderChart(parsedPts, xLabels, totalSpanSec, parsedMeterPts);
      }, 0);
    },

    // App 端不支持小程序 canvas 2D 节点的 node.getContext()，改用旧版 CanvasContext：
    // 画布尺寸用 SelectorQuery 只取 size，实际绘制在 _doDraw 末尾 ctx.draw() 提交。
    _renderChart(parsedPts, xLabels, totalSpanSec, parsedMeterPts) {
      if (this.activeTab !== 'clamp' || this._pageVisible === false) return;
      if (this._canvasLogicalW > 0 && this._canvasLogicalH > 0) {
        this._paintChart(parsedPts, xLabels, totalSpanSec, parsedMeterPts);
        return;
      }
      const query = uni.createSelectorQuery().in(this);
      query.select('#antiTheftChart').fields({ size: true }).exec((res) => {
        if (this.activeTab !== 'clamp') { this._chartRetryCount = 0; return; }
        const rect = res && res[0];
        if (!rect || !rect.width || !rect.height) {
          if (typeof this._chartRetryCount !== 'number') this._chartRetryCount = 0;
          if (++this._chartRetryCount > 5) { this._chartRetryCount = 0; return; }
          this._clampDrawTimer = setTimeout(() => {
            this._clampDrawTimer = null;
            this.drawChart();
          }, 100);
          return;
        }
        this._chartRetryCount = 0;
        this._canvasLogicalW = rect.width;
        this._canvasLogicalH = Math.min(rect.height, 220);
        this._paintChart(parsedPts, xLabels, totalSpanSec, parsedMeterPts);
      });
    },

    _paintChart(parsedPts, xLabels, totalSpanSec, parsedMeterPts) {
      if (this.activeTab !== 'clamp' || this._pageVisible === false || !this._canvasLogicalW || !this._canvasLogicalH) return;
      if (!this.clampCtx) this.clampCtx = uni.createCanvasContext('antiTheftChart', this);
      this._doDraw(this._canvasLogicalW, this._canvasLogicalH, parsedPts, xLabels, totalSpanSec, parsedMeterPts);
    },

    // ── 核心绘制管线 ──
    _doDraw(w, h, pts, xLabels, totalSpanSec, meterPts) {
      const ctx = this.clampCtx;
      if (!ctx) return;

      // 1. 清空并填白
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const leftMargin = 45, rightMargin = 20, topMargin = 20, bottomMargin = 30;
      const plotWidth = w - leftMargin - rightMargin;
      const plotHeight = h - topMargin - bottomMargin;
      if (plotWidth <= 0 || plotHeight <= 0) return;

      // 2. 绘制网格与外边框
      ctx.strokeStyle = '#e0e0e0';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) { 
        const y = topMargin + (i / 4) * plotHeight;
        ctx.beginPath(); ctx.moveTo(leftMargin, y); ctx.lineTo(leftMargin + plotWidth, y); ctx.stroke();
      }
      for (let i = 0; i <= 4; i++) { 
        const x = leftMargin + (i / 4) * plotWidth;
        ctx.beginPath(); ctx.moveTo(x, topMargin); ctx.lineTo(x, topMargin + plotHeight); ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(leftMargin, topMargin); ctx.lineTo(leftMargin, topMargin + plotHeight); ctx.lineTo(leftMargin + plotWidth, topMargin + plotHeight);
      ctx.stroke();

      // 【更新：将绿点（计量电流）也纳入 Y 轴最高值计算中，避免它跑到图表外面】
      const currents = (pts || []).map(p => Number(p && p.current))
        .concat((meterPts || []).map(p => Number(p && p.current)))
        .filter(n => !isNaN(n));
      let maxY = currents.length ? Math.max(0.01, ...currents) : 1.0;
      const padding = Math.max(0.01, maxY * 0.1);
      const yMin = 0;
      let yMax = maxY + padding;
      if (yMax <= yMin) yMax = yMin + 0.01;
      const yRange = yMax - yMin;

      // 3. 绘制 Y 轴文本
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#666666';
      if (typeof ctx.setTextAlign === 'function') ctx.setTextAlign('right'); else ctx.textAlign = 'right';
      if (typeof ctx.setTextBaseline === 'function') ctx.setTextBaseline('middle'); else ctx.textBaseline = 'middle';
      for (let i = 0; i <= 4; i++) {
        const value = yMin + (i / 4) * yRange;
        const y = topMargin + plotHeight - (value - yMin) / yRange * plotHeight;
        ctx.fillText(value.toFixed(3), leftMargin - 5, y); 
      }

      // 4. 绘制 X 轴文本
      if (typeof ctx.setTextAlign === 'function') ctx.setTextAlign('center'); else ctx.textAlign = 'center';
      if (typeof ctx.setTextBaseline === 'function') ctx.setTextBaseline('top'); else ctx.textBaseline = 'top';
      for (let i = 0; i <= 4; i++) {
        const x = leftMargin + (i / 4) * plotWidth;
        if (xLabels && xLabels[i]) {
          ctx.fillText(xLabels[i], x, topMargin + plotHeight + 8);
        }
      }

      // 5. 绘制平滑数据折线与圆点
      const total = pts.length;
      if (total > 0) {
        
        // A. 先画蓝色折线
        if (total >= 2) {
          ctx.beginPath();
          ctx.strokeStyle = '#2563EB';
          ctx.lineWidth = 2;
          ctx.lineJoin = 'round';
          for (let i = 0; i < total; i++) {
            // 【核心修复 3：根据真实的流逝时间占比来推算 X 坐标】
            const xOffsetRatio = totalSpanSec > 0 ? (pts[i].elapsed / totalSpanSec) : 0; 
            const x = leftMargin + xOffsetRatio * plotWidth;
            
            let y = topMargin + plotHeight - ((pts[i].current - yMin) / yRange) * plotHeight;
            if (isNaN(y)) y = topMargin + plotHeight / 2;
            
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        // B. 再画红色散点
        for (let i = 0; i < total; i++) {
          // 同样使用真实的流逝时间占比
          const xOffsetRatio = totalSpanSec > 0 ? (pts[i].elapsed / totalSpanSec) : 0;
          const x = leftMargin + xOffsetRatio * plotWidth;
          
          let y = topMargin + plotHeight - ((pts[i].current - yMin) / yRange) * plotHeight;
          if (isNaN(y)) y = topMargin + plotHeight / 2;
          
          ctx.beginPath();
          ctx.arc(x, y, 3.5, 0, 2 * Math.PI);  
          ctx.fillStyle = '#e74c3c'; 
          ctx.fill();
          
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#ffffff'; 
          ctx.stroke();
        }
      }

      // C. 【新增】画绿色计量电流三角形散点
      if (meterPts && meterPts.length > 0) {
        const R = 4.5; // 三角形外接圆半径，稍微调大一点保证与半径3.5的圆点在视觉面积上一致
        for (let i = 0; i < meterPts.length; i++) {
          const xOffsetRatio = totalSpanSec > 0 ? (meterPts[i].elapsed / totalSpanSec) : 0;
          const x = leftMargin + xOffsetRatio * plotWidth;
          let y = topMargin + plotHeight - ((meterPts[i].current - yMin) / yRange) * plotHeight;
          if (isNaN(y)) y = topMargin + plotHeight / 2;

          ctx.beginPath();
          // 正等边三角形的三点计算
          ctx.moveTo(x, y - R); // 上方顶点
          ctx.lineTo(x + R * 0.866, y + R * 0.5); // 右下 (sin60=0.866, cos60=0.5)
          ctx.lineTo(x - R * 0.866, y + R * 0.5); // 左下
          ctx.closePath(); // 闭合路线

          ctx.fillStyle = '#2ecc71'; // 非常高级清晰的宝石绿
          ctx.fill();

          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#ffffff'; // 与红点保持同风格的高级白边
          ctx.stroke();
        }
      }
      ctx.draw(false);
    },
    // ========== 计量电流抄读 ==========
    // 从持久化存档加载电表列表
    _loadClampMeterList() {
      try {
        const saved = uni.getStorageSync('anti-theft-meter-archive');
        if (saved && Array.isArray(saved)) {
          // ★ addr 统一归一化为「12 位大写 HEX」：
          // 组帧侧(_doClampMeter52/_doClampMeters53)本来就归一化，回包 key 也是大写 HEX，
          // 若存档里带空格/分隔符/小写，模板 clampMeterResults[meter.addr] 就查不到结果 → 三行全 "--"
          this.clampMeterList = saved
            .filter(r => r.addr && r.addr.replace(/[^0-9A-Fa-f]/g, '').length === 12)
            .map(r => ({ ...r, addr: r.addr.replace(/[^0-9A-Fa-f]/g, '').toUpperCase() }));
        }
      } catch (e) { this.clampMeterList = []; }
    },

    // 单表抄读: 构建 0x52 帧并发送
    readSingleMeter(meter) {
      if (!meter || !meter.addr) return;
      if (this._clampMeterReading) return;
      if (!this.bleConnected) { uni.showToast({ title: '设备未连接', icon: 'none' }); return; }
      // 先清掉目标表旧值：本次未回包时显示 "--"，而不是上一次的残留值
      // ⚠️ Vue3 无 this.$delete（uni-app 只 polyfill 了 $set），用原生 delete。
      //   原来这里调 $delete 会抛异常 → 本函数在发帧前就中断 → 点「抄读」毫无反应（抄不到表）。
      const addr = (meter.addr || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
      if (this.clampMeterResults[addr]) delete this.clampMeterResults[addr];
      this._startClampRead([meter]);
      this._doClampMeter52(meter);
    },

    // 全部抄读: 单表→0x52, 多表→0x53
    readAllMeters() {
      if (this.clampMeterList.length === 0) return;
      if (this._clampMeterReading) return;   // 抄读中防重复触发
      if (!this.bleConnected) { uni.showToast({ title: '设备未连接', icon: 'none' }); return; }
      // ★ 全量抄读 = 完整重读：清空旧结果缓存。
      //   1) 已删表的历史值不再残留（否则组合算法会把被删表电流算进去）；
      //   2) 本次没回包的表显示 "--"，而非上一次的旧值。
      this.clampMeterResults = {};
      rtlog('BIZ', `全量抄读 ${this.clampMeterList.length} 表`);
      this._startClampRead(this.clampMeterList);
      if (this.clampMeterList.length === 1) {
        this._doClampMeter52(this.clampMeterList[0]);
      } else {
        this._doClampMeters53(this.clampMeterList);
      }
    },

    // 启动抄读：初始化进度（总数/目标集合）+ 挂总超时
    _startClampRead(meters) {
      this.clampReadTotal = meters.length;
      this._clampReadState = {};
      this._clampReadingSet = {};
      meters.forEach(m => {
        const a = (m.addr || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
        this._clampReadingSet[a] = true;
      });
      this._clampMeterReading = true;
      this._armClampReadTimeout();
    },
    // 标记某表已回（ok/fail），全部回完则收尾
    _markClampRead(addrHex, ok) {
      if (!this._clampReadingSet || !this._clampReadingSet[addrHex]) return;  // 不在本次目标，忽略
      if (this._clampReadState[addrHex]) return;                              // 已标记过
      this.$set(this._clampReadState, addrHex, ok ? 'ok' : 'fail');
      if (Object.keys(this._clampReadState).length >= this.clampReadTotal) {
        this._finishClampRead();
      }
    },
    // 收尾：未回的表补标 fail → 清状态/超时 → toast 汇总
    _finishClampRead() {
      if (!this._clampMeterReading) return;   // 已收尾过，防重复 toast
      if (this._clampReadTimeout) { clearTimeout(this._clampReadTimeout); this._clampReadTimeout = null; }
      Object.keys(this._clampReadingSet || {}).forEach(addr => {
        if (!this._clampReadState[addr]) this.$set(this._clampReadState, addr, 'fail');
      });
      const done = Object.keys(this._clampReadState).length;
      const fail = Object.values(this._clampReadState).filter(v => v === 'fail').length;
      rtlog('BIZ', `抄读结束 成功${done - fail} 失败${fail}`);
      console.log('[Clamp] 抄读结束 成功', done - fail, '失败', fail);
      this._clampMeterReading = false;
      this._clampMeterPending53 = null;
      if (done > 0) {
        uni.showToast({ title: `抄读完成：成功${done - fail} · 失败${fail}`, icon: 'none', duration: 2500 });
      }
    },
    // 总超时兜底：某组丢包一直无回包时，避免按钮永久卡在「抄读中」
    _armClampReadTimeout() {
      if (this._clampReadTimeout) clearTimeout(this._clampReadTimeout);
      this._clampReadTimeout = setTimeout(() => {
        this._clampReadTimeout = null;
        this._finishClampRead();
      }, 60000);
    },
    // 行状态：'' 无角标 / 'ok' 已回成功 / 'fail' 失败 / 'pending' 等待中（仅抄读中显示）
    clampReadStatus(meter) {
      if (!this._clampMeterReading) return '';
      const a = (meter && meter.addr ? meter.addr : '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
      return this._clampReadState[a] || 'pending';
    },

    // 0x52 单表组帧+发送
    async _doClampMeter52(meter) {
      const addr = meter.addr.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
      const is698 = meter.protocol === '698';
      const frame = is698 ? this.build698FullCmd(addr, 'current') : this.build645FullCmd(addr, 'current');
      if (!frame) { uni.showToast({ title: '组帧失败', icon: 'none' }); this._finishClampRead(); return; }
      this._clampMeterReading = true;
      try { await this._sendCmd(frame); }
      catch (err) {
        this._finishClampRead();
        uni.showToast({ title: '发送失败', icon: 'none' });
      }
    },

    // 0x53 多表分组组帧+发送(首组)+队列追踪
    async _doClampMeters53(meters) {
      const type = 'current';
      const valid = meters.map(m => ({ ...m, addr: m.addr.replace(/[^0-9A-Fa-f]/g, '').toUpperCase() }));
      const groups = this._chunkMeters(valid, MAX_METERS_PER_53);
      const segTotal = groups.length === 1 ? 0 : groups.length;
      const frames = groups
        .map((g, idx) => this.build53MultiCmd(g, type, segTotal, segTotal === 0 ? 0 : idx + 1))
        .filter(f => f);
      if (frames.length === 0) { uni.showToast({ title: '组帧失败', icon: 'none' }); this._finishClampRead(); return; }
      this._clampMeterReading = true;
      this._clampMeterPending53 = frames.slice(1);
      // 证据留痕：把实际下发的 0x53 帧写进日志，便于对照设备回包排查"抄不到表"
      this.addMeterLog(`[0x53] 下发 ${valid.length} 表 / ${groups.length} 组，首帧=${bytesToHexNoSpace(frames[0])}`);
      try { await this._sendCmd(frames[0]); }
      catch (err) {
        this._clampMeterPending53 = null;
        this._finishClampRead();
        uni.showToast({ title: '发送失败', icon: 'none' });
      }
    },

    // 0x52 响应解析: 一比一复刻手持端 parseMeterResponseSmart + _parseMeterValue645
    _handleClampMeter52(data) {
      if (data.length < 8) { this._finishClampRead(); return; }
      const addrHex = bytesToHexNoSpace(data.slice(0, 6));
      const pType = data[6];
      console.log('[Clamp] 0x52 回包 addr=', addrHex, 'pType=', pType, 'dataLen=', data.length);

      if (pType === 0x02) {
        // === 645 协议: 剥 FE 唤醒码 + 异常检测 + 数据域提取（下沉到 parse645MeterFrame）===
        const f = parse645MeterFrame(data.slice(7));
        if (!f.ok) { this._finishClampRead(); return; }
        if (f.abnormal) {
          this.$set(this.clampMeterResults, addrHex, { ia: '异常', ib: '异常', ic: '异常' });
          this._markClampRead(addrHex, false); return;
        }
        if (f.dataLen <= 4) { this._finishClampRead(); return; }

        const valueBytes = f.valueBytes;
        if (valueBytes.length >= 9) {
          const { a: ia, b: ib, c: ic } = extract645ThreePhase(valueBytes, 'current');
          this.$set(this.clampMeterResults, addrHex, {
            ia: ia !== null ? ia.toFixed(3) : '--',
            ib: ib !== null ? ib.toFixed(3) : '--',
            ic: ic !== null ? ic.toFixed(3) : '--',
          });
          // 追加后处理
          this._applyClampRatio(addrHex);
          this._markClampRead(addrHex, true);
        } else {
          this.$set(this.clampMeterResults, addrHex, { ia: '数据不足', ib: '数据不足', ic: '数据不足' });
          this._markClampRead(addrHex, false);
        }
      } else if (pType === 0x03) {
        // === 698 协议: 剥 FE 唤醒码 + 帧定位 + OAD反查 + A-XDR解析 ===
        const pure698 = stripWakeupFE(data.slice(7));
        const endIdx698 = pure698.lastIndexOf(0x16);
        const mFrame = (pure698[0] === 0x68 && endIdx698 !== -1) ? pure698.slice(0, endIdx698 + 1) : null;
        if (!mFrame || mFrame.length < 4) {
          this.$set(this.clampMeterResults, addrHex, { ia: '定位失败', ib: '定位失败', ic: '定位失败' });
          this._markClampRead(addrHex, false); return;
        }

        // ★ 动态 OAD 反查 (复刻手持端 lookupMeta698), 而非硬编码
        const meta698 = lookupMeta698(mFrame);
        if (!meta698 || !meta698.oad) {
          this.$set(this.clampMeterResults, addrHex, { ia: 'OAD失败', ib: 'OAD失败', ic: 'OAD失败' });
          this._markClampRead(addrHex, false); return;
        }

        const parsed = this._parse698Response(mFrame, meta698.oad);
        // ★ 复刻手持端: 检查 rawValue 是否存在
        if (parsed.success && parsed.rawValue !== undefined) {
          const phases = format698ThreePhase(parsed, meta698.scale);
          this.$set(this.clampMeterResults, addrHex, { ia: phases[0], ib: phases[1], ic: phases[2] });
          //追加后处理
          this._applyClampRatio(addrHex);
          this._markClampRead(addrHex, true);
        } else {
          if (parsed && parsed.needRetry) {
            this.$set(this.clampMeterResults, addrHex, { ia: '电表忙', ib: '电表忙', ic: '电表忙' });
          } else {
            this.$set(this.clampMeterResults, addrHex, { ia: '失败', ib: '失败', ic: '失败' });
          }
          this._markClampRead(addrHex, false);
        }
      }
      this._calcMeterCurrent();
    },

    // 0x53 响应解析: 一比一复刻手持端 parse0x53Response + _parseMeterValue645
    _handleClampMeter53(data) {
      if (!data || data.length === 0) return;
      // ★ 单字节 = 设备错误码（FE 参数错误 / FF 内部错误…），必须先判！
      //   原代码先 `data.length < 3 → return`，把这段分支写成了永远不可达的死代码：
      //   设备一拒绝，本次抄读既不收尾也不出结果，界面就一直卡在「抄读中」→ 表现为「抄不到表」。
      if (data.length === 1) {
        this.addMeterLog(`[0x53] 设备返回错误码 0x${data[0].toString(16).toUpperCase().padStart(2, '0')}，本次抄读中止`, true);
        this._clampMeterPending53 = null;
        uni.showToast({ title: `抄读被设备拒绝(0x${data[0].toString(16).toUpperCase()})`, icon: 'none', duration: 2500 });
        this._finishClampRead();
        return;
      }
      if (data.length < 3) { this._finishClampRead(); return; }
      const { packets } = parse53SubPackets(data);
      if (packets.length === 0) {
        this.addMeterLog('[0x53] 回包解析出 0 个子包，帧结构异常', true);
        this._finishClampRead();
        return;
      }

      for (const pkt of packets) {
        const addrHex = pkt.addrHex;
        const protoType = pkt.protoType;
        const subFrame = pkt.subFrame;

        // 失败检测: 全0xFF (复刻手持端)
        if (pkt.isFailed) {
          // 证据留痕：设备确实回了全 FF（不是解析丢了），排查现场"抄不到表"时看这条
          this.addMeterLog(`[0x53] ${addrHex} 设备回全FF(无响应)，原始子帧=${bytesToHexNoSpace(pkt.subFrame)}`, true);
          this.$set(this.clampMeterResults, addrHex, { ia: '无响应', ib: '无响应', ic: '无响应' });
          this._markClampRead(addrHex, false);
          continue;
        }

        if (protoType === 0x02) {
          // === 645: 剥 FE 唤醒码 + 结构校验（下沉到 parse645MeterFrame），直接解析三相电流 ===
          const f = parse645MeterFrame(subFrame);
          if (!f.ok) {
            this.$set(this.clampMeterResults, addrHex, { ia: '帧异常', ib: '帧异常', ic: '帧异常' });
            this._markClampRead(addrHex, false);
            continue;
          }
          if (f.abnormal) {
            this.$set(this.clampMeterResults, addrHex, { ia: '异常', ib: '异常', ic: '异常' });
            this._markClampRead(addrHex, false);
            continue;
          }
          if (f.dataLen <= 4) { this._markClampRead(addrHex, false); continue; }
          if (f.valueBytes.length >= 9) {
            const { a: ia, b: ib, c: ic } = extract645ThreePhase(f.valueBytes, 'current');
            this.$set(this.clampMeterResults, addrHex, {
              ia: ia !== null ? ia.toFixed(3) : '--',
              ib: ib !== null ? ib.toFixed(3) : '--',
              ic: ic !== null ? ic.toFixed(3) : '--',
            });
            this._applyClampRatio(addrHex);
            this._markClampRead(addrHex, true);
          } else {
            this.$set(this.clampMeterResults, addrHex, { ia: '数据不足', ib: '数据不足', ic: '数据不足' });
            this._markClampRead(addrHex, false);
          }
        } else if (protoType === 0x03) {
          // === 698: 剥 FE 唤醒码 + 帧校验 + OAD反查 + A-XDR解析 ===
          const pure698 = stripWakeupFE(subFrame);
          if (pure698.length < 12 || pure698[0] !== 0x68) {
            this.$set(this.clampMeterResults, addrHex, { ia: '帧异常', ib: '帧异常', ic: '帧异常' });
            this._markClampRead(addrHex, false);
            continue;
          }
          // ★ 动态 OAD 反查 (复刻手持端)
          const meta698 = lookupMeta698(pure698);
          if (!meta698 || !meta698.oad) {
            this.$set(this.clampMeterResults, addrHex, { ia: 'OAD失败', ib: 'OAD失败', ic: 'OAD失败' });
            this._markClampRead(addrHex, false);
            continue;
          }
          const parsed = this._parse698Response(pure698, meta698.oad);
          if (parsed.success && parsed.rawValue !== undefined) {
            const phases = format698ThreePhase(parsed, meta698.scale);
            this.$set(this.clampMeterResults, addrHex, { ia: phases[0], ib: phases[1], ic: phases[2] });
            //追加后处理
            this._applyClampRatio(addrHex);
            this._markClampRead(addrHex, true);
          } else {
            this.$set(this.clampMeterResults, addrHex, { ia: '失败', ib: '失败', ic: '失败' });
            this._markClampRead(addrHex, false);
          }
        }
      }

      // 队列推进: 复刻手持端 _advance53Queue
      if (this._clampMeterPending53 && this._clampMeterPending53.length > 0) {
        const nextFrame = this._clampMeterPending53.shift();
        this._sendCmd(nextFrame);
      } else {
        this._clampMeterPending53 = null;
        this._finishClampRead();
        this._calcMeterCurrent();
      }
    },

    startListen(){if(this._listenTimer)return;this.addMeterLog('[0x22] Listen started (5s)...');rtlog('BIZ','启动侦听(0x22 每5s)');this._structureWarned=false;this.queryMeterNodeInfo();this._listenTimer=setInterval(()=>this.queryMeterNodeInfo(),5000);},
    stopListen(){if(!this._listenTimer)return;clearInterval(this._listenTimer);this._listenTimer=null;this.addMeterLog('[0x22] Listen stopped');rtlog('BIZ','停止侦听(0x22)');},

    // ========== 抄读信息配置表操作（复用 meterConfigTable） ==========
    // 行稳定 key 生成器：不能用 index 当 key，否则删除/插入行时 Vue 复用同一 DOM 节点，
    // 原生 input 层的数值不会跟着重排 → 表号/变比显示串行或脱离输入框。
    _genRowUid() {
      this._rowUidSeq += 1;
      return 'r' + Date.now().toString(36) + '_' + this._rowUidSeq;
    },
    // 切 Tab 时把外层 scroll-view 归零，并做一次 0 → 0.5 → 0 的微位移，
    // 强制小程序重新计算 input / canvas 等原生组件的屏幕坐标（同层渲染失效时的兜底重同步）。
    _resetMainScroll() {
      this.mainScrollTop = 0;
      this.$nextTick(() => {
        this.mainScrollTop = 0.5;
        this.$nextTick(() => { this.mainScrollTop = 0; });
      });
    },
    onMeterNumberInput(index, e) {
      if (!this.meterConfigTable[index]) return;
      this.meterConfigTable[index].addr = e.detail.value;
    },
    // 手动录入表号后失焦：已填满 12 位则自动保存档案（静默，不打断用户）
    onMeterNumberBlur(index) {
      const row = this.meterConfigTable[index];
      if (!row) return;
      const cleaned = (row.addr || '').replace(/[^0-9A-Fa-f]/g, '');
      if (cleaned.length === 12) {
        this._silentSaveArchive();
      }
    },
    // 1. 保存用户输入的变比
    onMeterRatioInput(index, e) {
      if (!this.meterConfigTable[index]) return;
      this.meterConfigTable[index].ratio = e.detail.value;
    },

    // 2. 从存档中获取某只表的变比
    _getMeterRatio(addrHex) {
      if (!addrHex) return 1;
      const meter = this.clampMeterList.find(m => m.addr && m.addr.toUpperCase() === addrHex.toUpperCase());
      const ratio = meter ? parseFloat(meter.ratio) : 1;
      return (isNaN(ratio) || ratio <= 0) ? 1 : ratio;
    },

    // 3. 【核心后置处理函数】：只对合法数字进行乘算覆写
    _applyClampRatio(addrHex) {
      const ratio = this._getMeterRatio(addrHex);
      if (ratio === 1) return; // 倍数为1，无需处理，直接跳过

      const res = this.clampMeterResults[addrHex];
      if (!res) return;

      // 提取转换逻辑
      const apply = (valStr) => {
        const num = parseFloat(valStr);
        return !isNaN(num) ? (num * ratio).toFixed(3) : valStr; // 异常文本（如"电表忙"）保持原样
      };

      // 覆写原始结果
      this.$set(this.clampMeterResults, addrHex, {
        ia: apply(res.ia),
        ib: apply(res.ib),
        ic: apply(res.ic)
      });
    },
    addMeterRow() {
      this.meterConfigTable.push({ rowUid: this._genRowUid(), addr: '', nid: '', protocol: this.meterProtocol });
    },
    // 扫码添加电表：uni.scanCode 扫条码 → 去末位校验位 → 取最右 12 位（与掌机·数据抄读规则一致）
    // 添加即自动保存档案；扫到已存在的表号去重不重复加
    scanAddMeter() {
      uni.scanCode({
        scanType: ['barCode'],
        success: (res) => {
          const parsed = extractAddressFromBarcode(res.result);
          if (!parsed || !parsed.address) {
            uni.showToast({ title: '未识别出表号', icon: 'none' });
            return;
          }
          const addr = parsed.address;
          if (this.meterConfigTable.some(r => r.addr === addr)) {
            uni.showToast({ title: '该表已在列表', icon: 'none' });
            return;
          }
          this.meterConfigTable.push({ rowUid: this._genRowUid(), addr, nid: '', protocol: this.meterProtocol });
          this._silentSaveArchive();
          uni.showToast({ title: '已添加并保存', icon: 'success' });
        },
        fail: () => {}
      });
    },
    removeMeterRow(index) {
      const before = this.meterConfigTable.length;
      const row = this.meterConfigTable[index];
      // 删除档案行时同步清除该表的抄读结果缓存，避免残留值继续参与计量电流组合计算。
      // ⚠️ 必须用原生 delete，不能用 this.$delete：
      //   本项目是 Vue3（manifest vueVersion=3），uni-app 只 polyfill 了 $set，**没有 $delete**。
      //   调 this.$delete 会抛 "is not a function"，函数在此中断 → 下面 filter 永远不执行
      //   → 点删除没反应（这是"删除失效"的真正根因，与 canvas / 原生组件无关）。
      if (row && row.addr) {
        const addr = (row.addr || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
        if (this.clampMeterResults[addr]) delete this.clampMeterResults[addr];
      }
      // ★ 用 filter 生成新数组整体替换，而非 splice：
      //   splice 是数组变异，部分基础库/渲染层下不能稳定触发 scroll-view 内 v-for 的重绘；
      //   整体替换数组赋值给响应式属性，能 100% 触发视图更新。
      this.meterConfigTable = this.meterConfigTable.filter((_, i) => i !== index);
      const after = this.meterConfigTable.length;
      rtlog('UI', `删除档案 ${before}→${after}${row && row.addr ? ' (' + row.addr + ')' : ''}`);
      uni.showToast({ title: `删除: ${before}→${after}`, icon: 'none', duration: 2000 });
    },
    onMeterProtocolChange(e) { this.meterProtocol = e.detail.value; this.clearResults(); },
    _onRowProtocolChange(idx, e) {
      if (!this.meterConfigTable[idx]) return;
      this.meterConfigTable[idx].protocol = e.detail.value;
    },

    clearResults() { this.meterResultsMap = {}; this.activeActionBtn = ''; },

    // ========== 日志 ==========
    addMeterLog(msg, isErr) {
      try {
        const entry = { time: new Date().toLocaleTimeString(), msg: String(msg ?? ''), isError: !!isErr };
        this.meterLogs = [entry, ...this.meterLogs].slice(0, 200);
      } catch(e) { console.warn('[addMeterLog] err', e); }
    },

    // ========== DAR=2 重试调度 ==========
    _handleRetryIfNeeded(parsed, addrHex) {
      if (!parsed.needRetry) return false;
      if (this._retryCount >= 2) {
        this.addMeterLog('❌ DAR=2: 电表暂时失效(已重试2次)', true);
        this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败 (电表暂时失效)', '数据', '');
        this._triggerNextMeter();      // 单表串行轮询路径
        this._advance53Queue();        // 0x53 分组路径同步推进，避免卡死
        return true;
      }
      this._retryCount++;
      this.addMeterLog('⚡ DAR=2 重试 ' + this._retryCount + '/2 ...');
      if (this._retryTimer) clearTimeout(this._retryTimer);
      this._retryTimer = setTimeout(() => {
        this._retryTimer = null;
        if (this._lastSentFrame) {
          this._sendCmd(this._lastSentFrame);
        }
      }, 150);
      return true;
    },

    // ========== 组帧（转发到公共模块） ==========
    build645FullCmd(meterNo, type) { return _build645FullCmd(meterNo, type); },
    build698FullCmd(meterNo, type) { return _build698FullCmd(meterNo, type); },
    build53MultiCmd(meters, type, segmentTotal, segIndex) { return _build53MultiCmd(meters, type, segmentTotal, segIndex, this.meterProtocol); },

    // 将电表数组按指定大小切片为分组（每组最多 MAX_METERS_PER_53 个）
    _chunkMeters(arr, size) {
      const chunks = [];
      for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
      return chunks;
    },

    // 0x53 多表并发：>5 表自动按 5 个一组拆分，顺序发送每组，收到回包再发下一组
    async _start53MultiRead(validEntries, type, meta) {
      const groups = this._chunkMeters(validEntries, MAX_METERS_PER_53);
      const sTotal = groups.length === 1 ? 0 : groups.length;
      const frames = groups
        .map((g, idx) => this.build53MultiCmd(g, type, sTotal, sTotal === 0 ? 0 : idx + 1))
        .filter(f => f);
      if (frames.length === 0) { uni.showToast({ title: '组帧失败', icon: 'none' }); return; }

      this._pending53Queue = frames.slice(1);  // 缓存剩余待发分组，先发第 0 组
      this._currentMeterReq = { ...meta, key: type };
      this._pendingMeterQueue = [];            // 不走单表串行轮询
      this.addMeterLog(` 0x53 多表并发: ${validEntries.length} 表 → 拆分为 ${groups.length} 组(每组≤${MAX_METERS_PER_53})`);
      await this._sendCmd(frames[0]);
      this._arm53GroupTimeout();               // 等待本组回包，超时则跳到下一组
    },

    async doRead(type) {
      const bm = this.$bluetoothManager;
      if (!bm || !bm.getConnectionStatus().isConnected) {
        uni.showToast({ title: '设备未连接', icon: 'none' }); return;
      }
      const validEntries = this.meterConfigTable.filter(
        r => r.addr && r.addr.replace(/[^0-9A-Fa-f]/g, '').length === 12
      );
      if (validEntries.length === 0) {
        uni.showToast({ title: '请先添加有效表号', icon: 'none' }); return;
      }
      const validMeters = validEntries.map(r => r.addr);
      const meta = ITEM_META[type];
      if (!meta) return;
      const addr = validMeters[0];
      // 协议判定：单表路径取该表自身协议；多表 0x53 走 build53MultiCmd 内部逐表判定
      const firstEntry = validEntries[0] || {};
      const is698 = firstEntry.protocol ? firstEntry.protocol === '698' : this.meterProtocol === '698';

      this._retryCount = 0;
      if (this._retryTimer) { clearTimeout(this._retryTimer); this._retryTimer = null; }
      if (type !== 'currentEnergy_neg' && type !== 'frozenEnergy' && type !== 'frozenEnergy_neg') {
        this._pendingMeterQueue = validMeters.slice(1);
        this._pendingMeterType = type;
      }
      this.activeActionBtn = type;
      const cacheKey = addr + '_' + type;

      // === 645 专用多帧时序链条分流 ===
      if (!is698) {
        if (type === 'currentEnergy') {
          if (this._pendingEnergy[addr]) delete this._pendingEnergy[addr];
          this._pendingEnergy[addr] = { positive: null, negative: null };
        }
        else if (type === 'frozenEnergy') {
          if (this._pending645Phases[cacheKey]) delete this._pending645Phases[cacheKey];
          this._pending645Phases[cacheKey] = { time: null, positive: null, negative: null };
          const firstFrame = this.build645FullCmd(addr, 'frozenTime');
          if (!firstFrame) { uni.showToast({ title: '组帧失败', icon: 'none' }); return; }
          this._currentMeterReq = { ...meta, key: 'frozenTime', phase: 'time', pendingCacheKey: cacheKey, addr };
          this.addMeterLog(` 发送 抄读冻结时刻 → ${addr}`);
          await this._sendCmd(firstFrame);
          return;
        }
      }

      // 多表并发抄读（0x53）：>5 表自动拆包分组顺序抄读
      this._pending53Queue = null;
      this._clear53GroupTimeout();
      if (validMeters.length > 1) {
        await this._start53MultiRead(validEntries, type, meta);
        return;
      }

      // 单帧发送（电压/电流/698等）
      const v2Frame = is698 ? this.build698FullCmd(addr, type) : this.build645FullCmd(addr, type);
      if (!v2Frame) { uni.showToast({ title: '数据项暂不支持', icon: 'none' }); return; }
      this._currentMeterReq = { ...meta, key: type, addr, pendingCacheKey: cacheKey };
      this.addMeterLog(` 发送 ${meta.label} 读取命令 → ${addr}`);
      await this._sendCmd(v2Frame);
    },

    handleCurrentEnergyChain(addrHex, key, val, unit) {
      if (!this._pendingEnergy[addrHex]) {
        this._pendingEnergy[addrHex] = { positive: null, negative: null };
      }
      const cache = this._pendingEnergy[addrHex];
      if (key === 'currentEnergy') {
        cache.positive = val;
        const nextKey = 'currentEnergy_neg';
        const nextFrame = this.meterProtocol === '698'
          ? this.build698FullCmd(addrHex, nextKey)
          : this.build645FullCmd(addrHex, nextKey);
        if (!nextFrame) { delete this._pendingEnergy[addrHex]; this._triggerNextMeter(); return; }
        const negMeta = ITEM_META[nextKey];
        this._currentMeterReq = { ...negMeta, key: nextKey, isEnergyChain: true, addr: addrHex };
        this.addMeterLog(` 发送 当前反向电能 → ${addrHex}`);
        this._sendCmd(nextFrame).catch(() => { delete this._pendingEnergy[addrHex]; this._triggerNextMeter(); });
      } else if (key === 'currentEnergy_neg') {
        cache.negative = val;
        const p = cache.positive ?? 0;
        const n = cache.negative ?? 0;
        const display = `\n正向有功总: ${p.toFixed(2)}${unit}\n反向有功总: ${n.toFixed(2)}${unit}`;
        this._writeMeterResult(addrHex, 'currentEnergy', display, '当前电量', unit);
        delete this._pendingEnergy[addrHex];
        this._triggerNextMeter();
      }
    },

    handleFrozenEnergyChain(addrHex, key, payloadBytes) {
      const ck = addrHex + '_frozenEnergy';
      if (!this._pending645Phases[ck]) {
        this._pending645Phases[ck] = { time: null, positive: null, negative: null };
      }
      const cache = this._pending645Phases[ck];

      if (key === 'frozenTime') {
        let timeStr = '';
        for (let i = payloadBytes.length - 1; i >= 0; i--) {
          const val = (payloadBytes[i] - 0x33 + 256) % 256;
          timeStr += ((val >> 4) & 0x0F).toString() + (val & 0x0F).toString();
        }
        cache.time = `20${timeStr.slice(0,2)}-${timeStr.slice(2,4)}-${timeStr.slice(4,6)} ${timeStr.slice(6,8)}:${timeStr.slice(8,10)}`;

        this.addMeterLog(` 冻结时刻解析成功 [${cache.time}]，自动触发正向有功日冻结...`);
        const nextKey = 'frozenEnergy';
        const nextFrame = this.build645FullCmd(addrHex, nextKey);
        if (!nextFrame) { delete this._pending645Phases[ck]; this._triggerNextMeter(); return; }
        this._currentMeterReq = { ...ITEM_META[nextKey], key: nextKey, addr: addrHex, pendingCacheKey: ck };
        this._sendCmd(nextFrame).catch(() => { delete this._pending645Phases[ck]; this._triggerNextMeter(); });
      }
      else if (key === 'frozenEnergy') {
        const val = this.parseBCDToFloat645(payloadBytes.slice(0, 4), 100);
        cache.positive = val;
        this.addMeterLog(` 正向日冻结解析成功 [${val}kWh]，自动触发反向有功日冻结...`);
        const nextKey = 'frozenEnergy_neg';
        const nextFrame = this.build645FullCmd(addrHex, nextKey);
        if (!nextFrame) { delete this._pending645Phases[ck]; this._triggerNextMeter(); return; }
        this._currentMeterReq = { ...ITEM_META[nextKey], key: nextKey, addr: addrHex, pendingCacheKey: ck };
        this._sendCmd(nextFrame).catch(() => { delete this._pending645Phases[ck]; this._triggerNextMeter(); });
      }
      else if (key === 'frozenEnergy_neg') {
        const val = this.parseBCDToFloat645(payloadBytes.slice(0, 4), 100);
        cache.negative = val;

        const p = cache.positive ?? 0;
        const n = cache.negative ?? 0;
        const display = `\n冻结时刻: ${cache.time}\n` +
                        `冻结正向有功: ${p.toFixed(2)}kWh\n` +
                        `冻结反向有功: ${n.toFixed(2)}kWh`;
        this._writeMeterResult(addrHex, 'frozenEnergy', display, '冻结电量', 'kWh');
        delete this._pending645Phases[ck];
        this._triggerNextMeter();
      }
    },

    _triggerNextMeter() {
      if (!this._pendingMeterQueue || this._pendingMeterQueue.length === 0) {
        this.addMeterLog('所有表计轮询队列已抄读完成'); return;
      }
      const addr = this._pendingMeterQueue.shift();
      const type = this._pendingMeterType;
      const meta = ITEM_META[type];
      if (!meta) return;
      this.addMeterLog(`队列调度: 开始抄读 [${addr}] 剩余:${this._pendingMeterQueue.length}`);

      if (type === 'voltage' || type === 'current') {
        const frame = this.build645FullCmd(addr, type);
        if (!frame) { this._triggerNextMeter(); return; }
        this._currentMeterReq = { ...meta, key: type };
        this.addMeterLog(` 发送 ${meta.label} → ${addr}`);
        this._sendCmd(frame);
      } else if (type === 'currentEnergy') {
        const frame = this.build645FullCmd(addr, 'currentEnergy');
        if (!frame) { this._triggerNextMeter(); return; }
        this._currentMeterReq = { ...meta, key: 'currentEnergy' };
        this.addMeterLog(` 发送 当前电能 → ${addr}`);
        this._sendCmd(frame);
      } else {
        const frame = this.build645FullCmd(addr, type);
        if (!frame) { this._triggerNextMeter(); return; }
        this._currentMeterReq = { ...meta, key: type };
        this.addMeterLog(` 发送 ${meta.label} → ${addr}`);
        this._sendCmd(frame);
      }
    },

    // ========== 解析：0x52 智能剥壳 ==========
    parseMeterResponseSmart(rawHex, data) {
      console.log('[SMART] 进入 pType=', data[6]?.toString(16), ' data长:', data.length);
      if (data.length < 8) { this.addMeterLog('响应数据过短', true); return; }
      const addrHex = bytesToHexNoSpace(data.slice(0, 6));
      const pType = data[6];
      this.addMeterLog(` 电表: ${addrHex}  协议: ${pType === 0x02 ? 'DLT645' : 'DLT698'}`);

      if (pType === 0x02) {
        const pure645 = stripWakeupFE(data.slice(7));
        if (pure645.length < 12 || pure645[0] !== 0x68 || pure645[7] !== 0x68) {
          this.addMeterLog(' 645 剥壳失败', true);
          return;
        }
        const ctrlCode = pure645[8];
        const dataLen = pure645[9];
        console.log('[DEBUG_645] ctrlCode=0x' + ctrlCode.toString(16) + ' dataLen=' + dataLen + ' len=' + pure645.length + ' addrHex=' + addrHex);
        let reqItem = lookupMeta645(pure645) || this._currentMeterReq;
        if (!reqItem) {
          this.addMeterLog('DI 反查失败，丢弃', true);
          return;
        }
        reqItem = { ...reqItem };
        if (this._currentMeterReq && this._currentMeterReq.pendingCacheKey) {
          reqItem.phase = this._currentMeterReq.phase;
          reqItem.pendingCacheKey = this._currentMeterReq.pendingCacheKey;
          reqItem.label = reqItem.label || this._currentMeterReq.label;
        }
        this._parseMeterValue645(pure645, dataLen, addrHex, reqItem);
        return;
      }

      // 698 协议 — 剥 FE 唤醒码 + 帧定位
      const pure698 = stripWakeupFE(data.slice(7));
      const endIdx698 = pure698.lastIndexOf(0x16);
      const mFrame = (pure698[0] === 0x68 && endIdx698 !== -1) ? pure698.slice(0, endIdx698 + 1) : null;
      if (!mFrame || mFrame.length < 4) {
        this.addMeterLog(' 698 帧定位失败 (未找到68...16)', true);
        return;
      }
      console.log('[698诊断] mFrame长:', mFrame.length, ' 前10:', mFrame.slice(0,10));

      let meta698 = lookupMeta698(mFrame) || this._currentMeterReq;
      console.log('[698诊断] meta698:', JSON.stringify(meta698));
      if (!meta698) { this.addMeterLog('⚠️ OAD 反查失败, 丢弃', true); return; }

      // ===== 698 日冻结 50040200 拦截分支（原始帧扫描，不经过 _parse698Response）=====
      if (meta698.oad === '50040200') {
        // 纯解析（剥 APDU + 安全壳 + 提取时间 + 扫描电量数据块）已下沉到 parse698FrozenEnergy
        const frozen = parse698FrozenEnergy(mFrame);

        // A1. 异常检测：仅检查 APDU 首字节是否为 0xEE(ERROR-Response)
        if (frozen.abnormal) {
          this.addMeterLog(` [表号:${addrHex}] 电表返回日冻结异常 (数据不存在/无冻结记录)`);
          this._writeMeterResult(addrHex, 'frozenEnergy', `❌ 抄读失败 (数据不存在/无冻结记录)`, '冻结电量', 'kWh');
          this._triggerNextMeter();
          return;
        }

        // D. 写出结果并推进队列 [INDEX_0]
        const display = '\n冻结时刻: ' + frozen.formattedTime + '\n' +
                        '冻结正向有功: ' + frozen.posVal + 'kWh\n' +
                        '冻结反向有功: ' + frozen.negVal + 'kWh';
        this._writeMeterResult(addrHex, 'frozenEnergy', display, '冻结电量', 'kWh');
        this._triggerNextMeter();
        return;
      }

      const parsed = this._parse698Response(mFrame, meta698.oad);
      console.log('[698诊断] parsed:', JSON.stringify(parsed));
      console.log('[698诊断] addrHex:', addrHex);
      if (parsed.success) {
        if ((meta698.key === 'currentEnergy' || meta698.key === 'currentEnergy_neg') && parsed.values && parsed.values.length >= 5) {
          this.handleCurrentEnergyChain(addrHex, meta698.key, parsed.values[0] / meta698.scale, 'kWh');
          return;
        }
        const sc = meta698.scale, unit = meta698.unit;
        let display = '';
        if (parsed.rawValue !== undefined) {
          const phases = format698ThreePhase(parsed, sc);
          display = 'A:' + phases[0] + unit + ' B:' + phases[1] + unit + ' C:' + phases[2] + unit;
        } else {
          display = '解析失败';
        }
        this.addMeterLog(` [表号:${addrHex}] ${meta698.label}: ${display}`);
        this._writeMeterResult(addrHex, meta698.key, display, meta698.label, unit);
      } else {
        if (this._handleRetryIfNeeded(parsed, addrHex)) return;
        this.addMeterLog(` [表号:${addrHex}] ${meta698.label}: ${parsed.error || '解析失败'}`, true);
        this._writeMeterResult(addrHex, meta698.key || this.activeActionBtn, parsed.error || '解析失败', meta698.label || '数据', '');
      }
    },

    // ========== 698 响应解析 / BCD / 错误码（转发到公共模块） ==========
    _parse698Response(mFrame, oad) { return _parse698ResponseFn(mFrame, oad); },
    parseBCDToFloat645(bytes, sc) { return _parseBCDToFloat645(bytes, sc); },
    translate645Error(errCode) { return _translate645Error(errCode); },

    _parseMeterValue645(pure645, dataLen, addrHex, reqItem) {
      const frame = parse645MeterFrame(pure645);
      const ck = reqItem.pendingCacheKey;
      const targetAddr = reqItem.addr || addrHex;

      if (frame.abnormal || frame.dataLen <= 4) {
        const errText = frame.errText;

        if (ck && this._pending645Phases[ck]) {
          const cache = this._pending645Phases[ck];
          if (cache && cache.time) {
            const p = cache.positive !== null ? cache.positive + 'kWh' : '--';
            const n = cache.negative !== null ? cache.negative + 'kWh' : '--';
            const display = `\n冻结时刻: ${cache.time}\n冻结正向: ${p}\n冻结反向: ${n} (因${errText})`;
            this._writeMeterResult(targetAddr, reqItem.key, display, reqItem.label, 'kWh');
          }
          delete this._pending645Phases[ck];
        } else {
          this._writeMeterResult(targetAddr, reqItem.key, `抄读失败 (${errText})`, reqItem.label, reqItem.unit);
        }
        this._triggerNextMeter();
        return;
      }
      if (frame.dataLen <= 4) return;
      const valueBytes = frame.valueBytes;
      const sc = reqItem.scale, unit = reqItem.unit;

      // === 路径A：三相电压数据块 (0201FF00, 6B) ===
      if (reqItem.key === 'voltage' && valueBytes.length >= 6) {
        const { a: uA, b: uB, c: uC } = extract645ThreePhase(valueBytes, 'voltage');
        const fmt = v => (v === null || isNaN(v)) ? '--' : v + 'V';
        this._writeMeterResult(targetAddr, reqItem.key, `A:${fmt(uA)} B:${fmt(uB)} C:${fmt(uC)}`, reqItem.label, unit);
        this._triggerNextMeter();
        return;
      }

      // === 路径B：三相电流数据块 (0202FF00, 9B) ===
      if (reqItem.key === 'current' && valueBytes.length >= 9) {
        const { a: iA, b: iB, c: iC } = extract645ThreePhase(valueBytes, 'current');
        const fmt = v => (v === null || isNaN(v)) ? '--' : v + 'A';
        this._writeMeterResult(targetAddr, reqItem.key, `A:${fmt(iA)} B:${fmt(iB)} C:${fmt(iC)}`, reqItem.label, unit);
        this._triggerNextMeter();
        return;
      }

      // === 路径C：普通单值 BCD 解码 ===
      const val = this.parseBCDToFloat645(valueBytes, sc);
      if (val === null || isNaN(val)) { this.addMeterLog(' BCD校验失败', true); this._triggerNextMeter(); return; }

      // === 路径C.1：当前电能正/反归集 ===
      if (reqItem.key === 'currentEnergy' || reqItem.key === 'currentEnergy_neg') {
        this.handleCurrentEnergyChain(targetAddr, reqItem.key, val, unit);
        return;
      }

      // === 路径C.2：日冻结三帧时序链收集 ===
      if (ck && this._pending645Phases[ck]) {
        this.handleFrozenEnergyChain(targetAddr, reqItem.key, valueBytes);
        return;
      }

      // === 路径D：普通单帧数据写入 ===
      this._writeMeterResult(targetAddr, reqItem.key, val + unit, reqItem.label || reqItem.key, unit);
      this._triggerNextMeter();
    },

    _writeMeterResult(addrHex, key, display, label, unit) {
      const newMap = { ...this.meterResultsMap };
      if (!newMap[addrHex]) newMap[addrHex] = {};
      newMap[addrHex] = { ...newMap[addrHex], [key]: { display, label, unit } };
      this.meterResultsMap = newMap;
    },

    _write53FailResult(addrHex) {
      const req = this._currentMeterReq;
      const label = req ? req.label : '抄读';
      this._writeMeterResult(addrHex, req ? req.key : 'fail', '抄读失败', label, '-');
    },

    // 0x53 分组队列推进：发送下一组，全部完成则收尾；并挂载/清理分组超时保护
    _advance53Queue() {
      if (!this._pending53Queue) return;            // 单帧/单表模式不处理
      if (this._pending53Queue.length > 0) {
        const nextFrame = this._pending53Queue.shift();
        this.addMeterLog(` 0x53 发送下一组(剩余 ${this._pending53Queue.length} 组)...`);
        this._sendCmd(nextFrame);
        this._arm53GroupTimeout();
      } else {
        this.addMeterLog(' 0x53 所有分组抄读完成');
        this._pending53Queue = null;
        this._clear53GroupTimeout();
      }
    },
    // 分组超时保护：本组在超时时间内无回包则跳过，发送下一组，避免整轮卡死
    _arm53GroupTimeout() {
      this._clear53GroupTimeout();
      this._pending53Timer = setTimeout(() => {
        this._pending53Timer = null;
        this.addMeterLog(' 0x53 分组超时，跳过本组发下一组', true);
        this._advance53Queue();
      }, 10000);
    },
    _clear53GroupTimeout() {
      if (this._pending53Timer) { clearTimeout(this._pending53Timer); this._pending53Timer = null; }
    },

    // ========== 解析：0x53 多表回包 ==========
    parse53Response(data) {
      this._clear53GroupTimeout();   // 收到本组回包，取消超时保护
      if (!data || data.length < 3) return;
      if (data.length === 1) {
        const msgs = { 0x00: '正在抄表请等待', 0xFF: '输入数据长度不足', 0xFE: '分段总数或分段数错误', 0xFD: '分段电表数错误' };
        this.addMeterLog(msgs[data[0]] || `失败码 0x${data[0].toString(16)}`, true);
        this._advance53Queue();   // 本段失败也要继续下一组
        return;
      }
      const { meterCount, packets, overflowAddr } = parse53SubPackets(data);
      this.addMeterLog(` 0x53 回包: ${meterCount} 个电表`);

      for (const pkt of packets) {
        const addrHex = pkt.addrHex;
        const protoType = pkt.protoType;
        const subFrame = pkt.subFrame;

        if (pkt.isFailed) {
          this.addMeterLog(` [${addrHex}] 抄读失败(无响应)`, true);
          this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败 (无响应)', '数据', '');
          continue;
        }
        if (protoType === 0x02) {
          // 645: 剥 FE 唤醒码 + 结构校验
          const pure645 = stripWakeupFE(subFrame);
          if (pure645.length < 12 || pure645[0] !== 0x68 || pure645[7] !== 0x68) {
            this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败', '数据', '');
            continue;
          }
          const dLen = pure645[9];
          const meta = ITEM_META[this.activeActionBtn] || {};
          this._parseMeterValue645(pure645, dLen, addrHex, { ...meta, key: this.activeActionBtn });
        } else if (protoType === 0x03) {
          const pure698 = stripWakeupFE(subFrame);
          if (pure698.length < 12 || pure698[0] !== 0x68) {
            this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败', '数据', '');
            continue;
          }
          const meta698 = lookupMeta698(pure698) || this._currentMeterReq;
          if (!meta698 || !meta698.oad) {
            this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败', '数据', '');
            continue;
          }
          const parsed = this._parse698Response(pure698, meta698.oad);
          if (parsed.success && parsed.rawValue !== undefined) {
            const sc = meta698.scale, unit = meta698.unit;
            const phases = format698ThreePhase(parsed, sc);
            const display = 'A:' + phases[0] + unit + ' B:' + phases[1] + unit + ' C:' + phases[2] + unit;
            this._writeMeterResult(addrHex, meta698.key, display, meta698.label, unit);
          } else {
            if (parsed && this._handleRetryIfNeeded(parsed, addrHex)) continue;
            this._writeMeterResult(addrHex, this.activeActionBtn, '抄读失败', '数据', '');
          }
        }
      }
      if (overflowAddr) this.addMeterLog(` 0x53 子包 ${overflowAddr} 长度越界`, true);
      this._advance53Queue();   // 本段全部表解析完，发送下一组
    },

    // ========== 0x22 搜表 ==========
    async queryMeterNodeInfo() {
      const bm = this.$bluetoothManager;
      if (!bm || !bm.getConnectionStatus().isConnected) return uni.showToast({ title: '请先连接蓝牙', icon: 'none' });
      const did = bm.getConnectionStatus().connectedDevice;
      if (!did) return;
      const cmdBytes = [0x55, 0x00, 0x22, 0x00, 0x01, 0xFF];
      const cs = bm.calculateChecksum(cmdBytes);
      const fullCmd = [...cmdBytes, cs];
      const hexStr = fullCmd.map(b => b.toString(16).padStart(2, '0')).join(' ').toUpperCase();
      this._nodeQueryForMeter = true;
      this.addMeterLog(`[0x22搜表] 发送查询指令: ${hexStr}`);
      try { await bm.sendCommandToDevice(did, hexStr); uni.showToast({ title: '已发送节点查询指令', icon: 'none' }); }
      catch (e) { uni.showToast({ title: '发送失败', icon: 'none' }); }
    },

    handleMeterNodeInfo(data, is2A) {
      if (!data || data.length < 1) return;
      const parsed = is2A ? parseNodeInfo2A(data, this.scene) : parseNodeInfo22(data, this.scene);
      const { nodes, meta } = parsed;
      // 结构校验失败（nodeCount×块长与数据域长度不符）→ 整帧拒收，不进列表
      if (meta.rejected) {
        this.addMeterLog(`[0x${is2A ? '2A' : '22'}] 帧结构异常(${meta.rejected})，声明节点数=${meta.nodeCount} 实长=${data.length}B，已丢弃`, true);
        return;
      }
      this.addMeterLog(`[0x${is2A ? '2A' : '22'}回包] 节点数=${meta.nodeCount}，总长=${data.length}B`);
      if (is2A && meta.status !== 0x01) {
        this.addMeterLog('[0x2A] 未侦听到数据');
        uni.showToast({ title: '未侦听到数据', icon: 'none' });
        return;
      }
      if (meta.nodeCount === 0) { uni.showToast({ title: '未发现节点', icon: 'none' }); return; }
      // 侦听到原始节点但过滤后无合法 BCD 电表号 → 疑似国网/南网结构与设备不匹配，一次性提示
      if (nodes.length === 0) {
        if (!this._structureWarned) {
          this._structureWarned = true;
          uni.showToast({ title: '未识别到合法电表号，请确认国网/南网设置', icon: 'none', duration: 2800 });
        }
        return;
      }
      const ignored = new Set(this.ignoredMeterMacs || []);
      const valids = nodes.filter(n => !ignored.has(n.mac));
      if (valids.length === 0) {
        this.addMeterLog(`[0x${is2A ? '2A' : '22'}] 本次节点均为已忽略设备`);
        return;
      }
      const macMap = new Map(this.nodeList.map(n => [n.mac, n]));
      valids.forEach(n => { if (macMap.has(n.mac)) { Object.assign(macMap.get(n.mac), n); } else { macMap.set(n.mac, n); } });
      this.nodeList = [...macMap.values()].sort((a, b) => b.rssi - a.rssi);
      this.addMeterLog(`[0x${is2A ? '2A' : '22'}] 解析完成，共 ${this.nodeList.length} 个节点`);
    },

    // 加载忽略 MAC 黑名单（持久化，跨会话生效）
    _loadIgnoredMacs() {
      try {
        const saved = uni.getStorageSync('anti-theft-ignored-macs');
        if (Array.isArray(saved)) this.ignoredMeterMacs = saved;
      } catch (e) { this.ignoredMeterMacs = []; }
    },
    // 长按节点 → 忽略：非电表设备（CCO/路由/中继等）MAC 恰好为 12 位数字时会被当成电表，
    // 纯格式无法区分，故提供手动拉黑，之后侦听不再显示。
    ignoreNode(mac) {
      if (!mac) return;
      uni.showModal({
        title: '忽略该节点',
        content: `将 ${mac} 标记为非电表设备，之后侦听不再显示。`,
        confirmText: '忽略',
        success: (res) => {
          if (!res.confirm) return;
          if (!this.ignoredMeterMacs.includes(mac)) this.ignoredMeterMacs.push(mac);
          uni.setStorageSync('anti-theft-ignored-macs', this.ignoredMeterMacs);
          this.nodeList = this.nodeList.filter(n => n.mac !== mac);
          this.selectedNodes = this.selectedNodes.filter(m => m !== mac);
          uni.showToast({ title: '已忽略', icon: 'success' });
        }
      });
    },

    // 检索框键盘遮挡：聚焦 / 键盘弹出时，用精确 scrollTop 把检索行滚到 scroll-view 顶部，
    // 键盘上方的可视区全部留给筛选结果（配合 input adjust-position=false 禁用系统整页上推）。
    // 不用 scroll-into-view：它与 scroll-top 绑定同存时会被归零的 scroll-top 重置，且键盘弹出布局时序不稳。
    onSearchFocus() {
      clearTimeout(this._spacerTimer);
      // 底部占位撑起内容高度：列表即使收缩到 0 行，检索行也能贴顶（scrollTop 不被钳制）
      this.searchSpacerHeight = this._winHeight || 600;
      setTimeout(() => this._scrollSearchRowToTop(), 150);
    },
    onSearchKeyboard(e) {
      if (e && e.detail && e.detail.height > 0) {
        if (!this.searchSpacerHeight) this.searchSpacerHeight = this._winHeight || 600;
        setTimeout(() => this._scrollSearchRowToTop(), 150);
      }
    },
    // 失焦延迟收占位：给「插入节点」等按钮的 tap 留出完成时间，避免布局突变导致点击落空
    onSearchBlur() {
      clearTimeout(this._spacerTimer);
      this._spacerTimer = setTimeout(() => { this.searchSpacerHeight = 0; }, 500);
    },
    // 输入关键字会让列表收缩，iOS 会把 scroll-view 钳制到底部、检索行落回被键盘盖住 → 每次输入后重滚回贴顶
    onSearchInput(e) {
      this._nodeSearchKeyword = e.detail.value;
      this.$nextTick(() => this._scrollSearchRowToTop());
    },
    _scrollSearchRowToTop() {
      const q = uni.createSelectorQuery().in(this);
      q.select('#nodeSearchAnchor').boundingClientRect();
      q.select('.main-content').boundingClientRect();
      q.select('.main-content').scrollOffset();
      q.exec((rects) => {
        const node = rects && rects[0], view = rects && rects[1], sc = rects && rects[2];
        if (!node || !view || !sc) return;
        const target = Math.max(0, sc.scrollTop + (node.top - view.top) - 4);
        // scroll-top 绑定值不变不触发滚动：每次加微小偏移保证值变化，且不产生归零闪烁
        this._scrollTick = (this._scrollTick || 0) + 1;
        this.mainScrollTop = target + this._scrollTick * 0.0001;
      });
    },

    // 导出搜索结果（电表号/网络ID/信号强度）为真 .xlsx，并弹微信转发面板（复用 exportTextToFile 的 share 链路）
    exportSearchResult() {
      const rows = this.filteredNodes;
      if (!rows || rows.length === 0) { uni.showToast({ title: '暂无电表可导出', icon: 'none' }); return; }
      const buf = this._buildSearchXlsx(rows);
      if (!buf) { uni.showToast({ title: '导出失败', icon: 'none' }); return; }
      // 必须用同步版：shareFileMessage 要求紧随用户 tap 手势，异步写完再调会被手势校验拒绝
      exportTextToFileSync(buf, null, {
        baseName: '电表搜索',
        ext: 'xlsx',
        failText: '导出失败',
        shareSuccessText: '已转发',
        // 转发面板失败（机型/基础库差异）→ 自动打开文件预览，右上角菜单仍可转发
        onShareFail: (err, filePath, name) => {
          this.addMeterLog('[导出] shareFileMessage 失败: ' + ((err && err.errMsg) || '未知'), true);
          try {
            uni.openDocument({
              filePath: filePath,
              fileType: 'xlsx',
              showMenu: true,
              success: () => uni.showToast({ title: '文件已生成，可从右上角菜单转发', icon: 'none' }),
              fail: (e2) => {
                console.warn('[导出] openDocument 失败', e2);
                uni.showToast({ title: '文件已生成，可手动发送', icon: 'none' });
              }
            });
          } catch (e) {
            uni.showToast({ title: '文件已生成，可手动发送', icon: 'none' });
          }
        }
      });
    },
    // 真 .xlsx（SheetJS mini）：手机微信可直接预览；表号列存为文本，前导零不丢失
    _buildSearchXlsx(rows) {
      try {
        const header = ['\u5e8f\u53f7', '\u7535\u8868\u53f7', '\u7f51\u7edcID', '\u4fe1\u53f7\u5f3a\u5ea6'];
        const aoa = [header].concat(rows.map((n, i) => [i + 1, String(n.mac || ''), String(n.nid || ''), String(n.rssi == null ? '' : n.rssi)]));
        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        // 列宽：电表号 12 位留足宽度
        ws['!cols'] = [{ wch: 8 }, { wch: 16 }, { wch: 10 }, { wch: 10 }];
        XLSX.utils.book_append_sheet(wb, ws, '\u7535\u8868\u641c\u7d22');
        const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        // 统一转成 ArrayBuffer（小程序 writeFileSync 只收 ArrayBuffer/字符串）
        if (out instanceof ArrayBuffer) return out;
        if (out && out.buffer) return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
        return new Uint8Array(out).buffer;
      } catch (e) {
        const msg = (e && (e.message || e.errMsg)) || String(e);
        console.error('[导出] 生成 xlsx 失败', e);
        this.addMeterLog('[导出] 生成xlsx失败: ' + msg, true);
        uni.showToast({ title: ('生成失败:' + msg).slice(0, 30), icon: 'none' });
        return null;
      }
    },
    // SpreadsheetML 2003(.xls) 纯文本拼装：单元格一律 String 类型，避免表号前导零丢失 / 数值被转公式
    _buildSearchXls(rows) {
      const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const cell = (v) => '<Cell><Data ss:Type="String">' + esc(v) + '</Data></Cell>';
      let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
      xml += '<?mso-application progid="Excel.Sheet"?>\n';
      xml += '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n';
      xml += '<Styles><Style ss:ID="h"><Font ss:Bold="1"/></Style></Styles>\n';
      xml += '<Worksheet ss:Name="\u7535\u8868\u641c\u7d22"><Table>\n';
      xml += '<Row>' + ['\u5e8f\u53f7', '\u7535\u8868\u53f7', '\u7f51\u7edcID', '\u4fe1\u53f7\u5f3a\u5ea6'].map((h) => '<Cell ss:StyleID="h"><Data ss:Type="String">' + esc(h) + '</Data></Cell>').join('') + '</Row>\n';
      rows.forEach((n, i) => {
        xml += '<Row>' + cell(i + 1) + cell(n.mac) + cell(n.nid || '') + cell(n.rssi) + '</Row>\n';
      });
      xml += '</Table></Worksheet></Workbook>';
      return xml;
    },

    toggleNodeSelect(mac) {
      const idx = this.selectedNodes.indexOf(mac);
      if (idx === -1) this.selectedNodes = [...this.selectedNodes, mac];
      else this.selectedNodes = this.selectedNodes.filter(m => m !== mac);
    },

    insertSelectedNodes() {
      const nodes = [...this.selectedNodes];
      if (nodes.length === 0) { uni.showToast({ title: '请先勾选节点', icon: 'none' }); return; }
      const count = nodes.length;
      const existingAddrs = this.meterConfigTable.map(r => r.addr);
      const archive = uni.getStorageSync('anti-theft-meter-archive') || [];
      nodes.forEach(mac => {
        if (!existingAddrs.includes(mac)) {
          const snap = this.nodeList.find(n => n.mac === mac) || {};
          const existing = archive.find(r => r.addr === mac);
          this.meterConfigTable.push({ rowUid: this._genRowUid(), addr: mac, nid: snap.nid || '--', protocol: existing ? existing.protocol : '645' });
        }
      });
      this.selectedNodes = [];
      this._silentSaveArchive();   // 添加即自动保存档案
      uni.showToast({ title: `已插入 ${count} 个节点`, icon: 'success' });
    },

    // 静默保存（不弹 toast）：供「扫码添加」「手动录入 12 位后失焦」自动落盘复用
    _silentSaveArchive() {
      // ★ 存档时即归一化表号（12 位大写 HEX），保证列表/组帧/回包 key/模板查询四者一致
      // 非破坏式：只归一化合法行，空行/非法行原样保留（不删用户填了一半的行）
      this.meterConfigTable = this.meterConfigTable.map(r =>
        (r.addr && r.addr.replace(/[^0-9A-Fa-f]/g, '').length === 12)
          ? { ...r, addr: r.addr.replace(/[^0-9A-Fa-f]/g, '').toUpperCase() }
          : r
      );
      uni.setStorageSync('anti-theft-meter-archive', this.meterConfigTable);
      this._loadClampMeterList();   // 即时刷新钳表监测列表
    },

    saveMeterArchive() {
      this._silentSaveArchive();
      uni.showToast({ title: '档案已保存', icon: 'success' });
    },

    loadMeterArchive() {
      const saved = uni.getStorageSync('anti-theft-meter-archive');
      if (saved && Array.isArray(saved) && saved.length > 0) {
        // 旧档案没有 rowUid，读盘时补齐（模板 :key 依赖它）
        this.meterConfigTable = saved.map(r => ({ ...r, rowUid: r.rowUid || this._genRowUid() }));
      }
    },

  }
}
</script>
<style scoped>
/* 三段式 Flex 根容器：固定视口，整体不滚动；状态栏/顶栏/Tab 栏都不参与伸缩 */
.container{display:flex;flex-direction:column;height:100vh;background:#f5f7fa;overflow:hidden}
.status-bar{width:100%;background:#ffffff;flex-shrink:0}
.top-bar{display:flex;justify-content:space-between;align-items:center;padding:20rpx;background:linear-gradient(135deg,#2563EB 0%,#1D4ED8 100%);color:#fff;border-radius:0;flex-shrink:0;position:relative}
.back-btn{display:flex;align-items:center;min-width:60rpx}
.back-arrow{font-size:28rpx;color:rgba(255,255,255,0.85)}
.title{font-size:36rpx;font-weight:bold}
.top-bar-placeholder{min-width:60rpx}
/* 只需撑满剩余高度；padding-bottom 的 260rpx 魔法数已随 Tab 栏回归 flex 流而删除 */
.main-content{flex:1;min-height:0;width:100%;box-sizing:border-box;padding:20rpx}
.tab-content{width:100%}
/* 从 position:fixed 浮层改为正常 flex 子项：容器自动为它预留 100rpx，
   这是能删掉 .main-content 里 padding-bottom 魔法数的前提 */
.custom-tab-bar{display:flex;flex-shrink:0;height:calc(100rpx + constant(safe-area-inset-bottom));height:calc(100rpx + env(safe-area-inset-bottom));padding-bottom:constant(safe-area-inset-bottom);padding-bottom:env(safe-area-inset-bottom);box-sizing:border-box;background:#fff;border-top:1rpx solid #eee}
.tab-item{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center}
.tab-text{font-size:22rpx;color:#7f8c8d;margin-top:4rpx}
.tab-item.active .tab-text{color:#2563EB}
.ble-rssi{font-size:22rpx;color:#27ae60}
.ble-version{font-size:22rpx;color:#888}
.cmd-section{display:flex;gap:16rpx}
.cmd-input{flex:1;background:#fff;border-radius:16rpx;padding:16rpx 24rpx;font-size:26rpx}
.cmd-send{background:#2563EB;color:#fff;font-size:26rpx;border-radius:16rpx;padding:16rpx 32rpx;border:none}
.cmd-send::after{border:none}
.modal-empty{text-align:center;color:#999;padding:40rpx;font-size:26rpx}
.status-text{margin-left:12rpx}
/* 电表搜索卡片：三键一行等宽 + 内嵌节点选择区 */
.search-btn-row .btn-detect{flex:1;width:auto;height:80rpx;line-height:80rpx;font-size:26rpx;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 8rpx}
.node-panel{margin-top:16rpx;border-top:1rpx solid #eee;padding-top:16rpx}
/* 顶部工具行：检索框 + 已选计数 + 插入节点按钮 同行，免滚到底部操作 */
.node-panel-head{display:flex;align-items:center;gap:14rpx;margin-bottom:12rpx}
.node-panel-search{flex:1;min-width:0;height:60rpx;border:1rpx solid #ddd;border-radius:10rpx;padding:0 16rpx;font-size:24rpx}
.node-panel-head .selected-count{font-size:24rpx;color:#666;flex-shrink:0;white-space:nowrap}
.node-panel-head .btn-insert{flex-shrink:0;font-size:24rpx;padding:0 24rpx;height:60rpx;line-height:60rpx;margin:0}
.node-panel-head .btn-insert[disabled]{opacity:.5}
.node-list{background:#fff;border-radius:20rpx;padding:10rpx;margin-bottom:16rpx;overflow:hidden}
/* ===== 新按钮规范（方案B）：去渐变、主次分层，主色 #2563EB ===== */
/* 主操作按钮：实心主色 */
.btn-solid{width:100%;height:80rpx;line-height:80rpx;font-size:28rpx;font-weight:500;background:#2563EB;color:#fff;border:none;border-radius:12rpx;margin:0}
.btn-solid::after{border:none}
.btn-solid[disabled]{opacity:.5}
/* 次按钮：白底描边主色（ghost），标题行小按钮默认 72rpx */
.btn-ghost{height:72rpx;line-height:68rpx;font-size:26rpx;font-weight:500;background:#fff;color:#2563EB;border:2rpx solid #2563EB;border-radius:12rpx;margin:0;padding:0 28rpx;box-sizing:border-box}
.btn-ghost::after{border:none}
.btn-ghost[disabled]{opacity:.45}
/* 危险次按钮：浅红底深红字（ghost danger），不再大面积纯红 */
.btn-ghost-danger{height:80rpx;line-height:80rpx;font-size:28rpx;font-weight:500;background:#FEE2E2;color:#DC2626;border:none;border-radius:12rpx;margin:0}
.btn-ghost-danger::after{border:none}
.btn-ghost-danger[disabled]{opacity:.45}
/* 按钮行内等宽统一高度 80rpx */
.btn-row .btn-solid,.btn-row .btn-ghost,.btn-row .btn-ghost-danger{flex:1;width:auto}
.btn-row .btn-ghost{height:80rpx;line-height:76rpx;font-size:28rpx;padding:0}
/* 设备信息信息行 */
.info-row{display:flex;justify-content:space-between;align-items:center;padding:16rpx 0;border-bottom:1rpx solid #f0f0f0;font-size:28rpx}
.info-row:last-child{border-bottom:none}
.info-label{color:#666}
.info-value{color:#1a1a1a;font-weight:500;text-align:right}
.status-box{margin-top:16rpx;padding:16rpx;background:#f0f2f5;border-radius:10rpx}
.status-line{font-size:26rpx;color:#333;white-space:pre-line;line-height:1.8}
.status-green{color:#2ecc71}
.status-hint{color:#bdc3c7}
.net-list-scroll{max-height:500rpx;margin-top:12rpx}
.net-row{display:flex;align-items:center;padding:14rpx 10rpx;border-bottom:1rpx solid #eee;font-size:24rpx}
.row-alt{background:#fafbfc}
.td-num{flex:0 0 50rpx;text-align:center;color:#999}
.td-mac{flex:1;font-family:monospace;color:#2563EB}
.td-rssi{flex:0 0 140rpx;text-align:center;font-weight:bold;color:#2ecc71}
.td-band{flex:0 0 100rpx;text-align:center;color:#e67e22}
.no-net-tip{padding:20rpx;text-align:center;font-size:24rpx;color:#e67e22}
.form-item{margin:16rpx 0}
.picker{padding:20rpx;background:#f0f2f5;border-radius:10rpx;font-size:28rpx;color:#333;text-align:center}
/* ===== 频段搜索下拉（0x33）===== */
/* 触发区复刻 .picker 的观感，改为左右分栏：左侧固定标题，右侧显示当前档位 */
.scan-picker{display:block;margin-bottom:16rpx}
.scan-mode-view{display:flex;justify-content:space-between;align-items:center;padding:20rpx;background:#f0f2f5;border-radius:10rpx;font-size:28rpx;color:#333}
.scan-mode-label{color:#666}
.scan-mode-value{color:#2563EB;font-weight:600}
/* 搜索中禁用下拉。用 class 而非 [disabled] 属性选择器，避免小程序端对自定义元素属性选择器的兼容差异 */
.scan-mode-disabled{opacity:.5}
.btn-detect{width:100%;height:88rpx;line-height:88rpx;font-size:32rpx;font-weight:600;background:linear-gradient(135deg,#2563EB,#1D4ED8);color:#fff;border:none;border-radius:12rpx}
.btn-searching{background:linear-gradient(135deg,#95a5a6,#7f8c8d)}
.btn-row{display:flex;gap:16rpx}
.btn-stop{background:linear-gradient(135deg,#e74c3c,#c0392b)}
.btn-stop[disabled]{opacity:.5}
.btn-clear{background:linear-gradient(135deg,#95a5a6,#7f8c8d)}
.btn-export{background:#27ae60}
.btn-export[disabled]{opacity:.5}
.status-text{display:block;text-align:center;margin-top:16rpx;font-size:26rpx;color:#2ecc71}
/* ⚠️ .status-text 的默认色是硬编码绿色，.status-error 必须写在其之后才能覆盖（两者优先级相同） */
.status-error{color:#e74c3c}
.status-empty{color:#bdc3c7}
.status-listening{color:#2563EB}
.node-table-scroll{max-height:600rpx}
.node-table-header{display:flex;padding:12rpx 8rpx;background:#f0f2f5;border-radius:8rpx 8rpx 0 0;font-size:22rpx;font-weight:bold;color:#555;justify-content:space-evenly}
.node-table-row{display:flex;padding:12rpx 8rpx;border-bottom:1rpx solid #f0f0f0;font-size:22rpx;align-items:center;justify-content:space-evenly}
.row-alt{background:#fafbfc}
.th-mac,.td-mac{flex:0 0 200rpx;text-align:center}
.th-nid,.td-nid{flex:0 0 100rpx}
.th-rssi,.td-rssi{flex:0 0 100rpx;text-align:center}
.td-mac{font-family:monospace;color:#2563EB}
.td-nid{font-family:monospace;color:#555}
.td-rssi{font-weight:bold;color:#2ecc71}
.card{background:#fff;border-radius:24rpx;padding:24rpx;margin-bottom:20rpx}
.card-title{font-size:30rpx;font-weight:600;margin-bottom:16rpx;color:#333;display:flex;align-items:center}
.card-title-text{flex:1}
/* 表头固定行高 72rpx */
.config-header{display:flex;align-items:center;height:72rpx;box-sizing:border-box;background:#f5f6f8;padding:0 20rpx;border-radius:10rpx 10rpx 0 0;font-size:24rpx;font-weight:600;color:#666}
/* 数据行固定行高 100rpx（+1rpx 下边框 = 102rpx），
   与 archiveScrollHeight 的「行数 × 102」精确对应：既不裁切也不留白。
   固定行高同时消除了原生 input 因内容高度差异反复重算导致的错位。 */
.config-row{display:flex;align-items:center;height:100rpx;box-sizing:border-box;padding:0 20rpx;border-bottom:1rpx solid #eee;font-size:26rpx}
/* ===== 抄读信息配置：5 列横向宽度重新分配 =====
   每行可用宽度 = 750 - main-content(20×2) - card(24×2) - 行内边距(20×2) = 622rpx
   前四列定宽：208 + 128 + 74 + 56 = 466rpx，剩余 156rpx 由 .col-proto 的 flex:1 吸收。
   .config-header 与 .config-row 的水平内边距相同、列顺序一致 → 表头与数据行天然对齐。 */
/* 第1列 电表标号：由 flex:3 改定宽 208rpx（12 位 HEX 约需 158rpx + 输入框内边距） */
.col-addr{flex:0 0 208rpx;min-width:0}
/* 第2列 网络标识符：定宽 128rpx，字号压到 22rpx（「网络标识符」5 字 = 110rpx，留 18rpx 余量）*/
.col-nid{flex:0 0 128rpx;min-width:0;font-size:22rpx;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* 第3列 抄读协议：flex:1 吃掉前两列省下的全部空间，让 698/645 单选框舒展排布 */
.col-proto{flex:1;min-width:0;display:flex;justify-content:center;align-items:center;gap:4rpx}
/* 第4列 变比：定宽 74rpx */
.col-ratio{flex:0 0 74rpx;min-width:0;display:flex;justify-content:center;align-items:center}
/* 第5列 删除：定宽 56rpx，与 .btn-del 的 56×56 对齐 */
.col-del{flex:0 0 56rpx;display:flex;justify-content:center;align-items:center}
.col-proto label{font-size:20rpx;display:flex;align-items:center;margin-right:0;white-space:nowrap}
/* 输入框左右内边距 12rpx → 6rpx，给 12 位表号再腾出 12rpx 可见空间 */
.config-input{width:100%;padding:8rpx 6rpx;border:1rpx solid #ddd;border-radius:8rpx;font-size:24rpx;box-sizing:border-box}
/* 变比：外层占列宽，内层缩小到列的 75%。
   必须写在 .config-input 之后 + 用后代选择器提高优先级，
   否则被 .config-input{width:100%;padding:8rpx 6rpx} 反向覆盖，永远缩不进去。 */
.ratio-wrap{display:flex;justify-content:center;align-items:center;width:100%}
.ratio-wrap .ratio-input{width:75%;height:44rpx;min-height:44rpx;padding:0 4rpx;font-size:20rpx;text-align:center}
.btn-del{width:56rpx;height:56rpx;border-radius:50%;background:#e74c3c;color:#fff;font-size:32rpx;line-height:56rpx;padding:0;text-align:center;border:none;flex-shrink:0}
.btn-del::after{border:none}
.archive-footer{display:flex;justify-content:flex-end;margin-top:16rpx}
.meter-archive-card{min-height:400rpx}
/* 小程序 scroll-view 竖向滚动必须给「确定高度」，只给 max-height 会让内部
   原生 input 的高度基准失效、内容溢出容器飘到底部。高度改由 :style 动态绑定。 */
.archive-scroll{overflow-y:auto;min-height:0}
.archive-empty{text-align:center;color:#999;padding:60rpx;font-size:26rpx}
/* 底部操作行：手动添加 / 扫码添加 / 保存 三按钮一行 */
.archive-action-row{display:flex;gap:16rpx;margin-top:20rpx}
.btn-archive-add{flex:1;height:76rpx;line-height:76rpx;background:#eaf3fb;color:#2563EB;border:2rpx solid #b8d8f0;border-radius:12rpx;font-size:26rpx;padding:0}
.btn-archive-add::after{border:none}
.btn-archive-save{flex:1;height:76rpx;line-height:76rpx;background:#2563EB;color:#fff;border:none;border-radius:12rpx;font-size:26rpx;padding:0}
.btn-archive-save::after{border:none}
.th-check,.td-check{flex:0 0 60rpx;display:flex;align-items:center;justify-content:center}
.checkbox{width:32rpx;height:32rpx;line-height:32rpx;text-align:center;border:2rpx solid #ccc;border-radius:6rpx;font-size:20rpx;flex-shrink:0;color:transparent}
.checkbox.checked{background:#2563EB;border-color:#2563EB;color:#fff}
.rssi-good{color:#27ae60}
.selected-count{font-size:26rpx;color:#666}
.btn-insert{background:linear-gradient(135deg,#2563EB,#1D4ED8);color:#fff;border-radius:12rpx;border:none;font-size:26rpx;padding:0 32rpx}
.btn-insert::after{border:none}
/* ========== 钳表监测样式 ==========
   三段式 Flex：.clamp-page 撑满 .container 剩余高度，
   内部再分「固定区 flex-shrink:0」+「滚动区 flex:1」。 */
/* ★ min-height:0 必须有：flex 子项默认 min-height:auto 不允许收缩到内容高度以下，
   漏掉这行内层 scroll-view 就滚不动、整页反而被撑破 */
.clamp-page{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:#f5f5f5}
/* 首屏固定区：大字卡 + 三栏 + 控制面板，永不参与滚动 */
.clamp-fixed{flex-shrink:0;padding:20rpx 20rpx 0}
/* 滚动区：独占剩余全部高度 */
.clamp-scroll{flex:1;min-height:0;box-sizing:border-box;padding:20rpx}
.clamp-device-card{background:#fff;border-radius:32rpx;padding:24rpx;margin-bottom:30rpx;text-align:center}
.clamp-device-name{font-size:36rpx;font-weight:600;margin-bottom:8rpx}
.clamp-device-mac{font-size:28rpx;color:#666;margin-bottom:8rpx}
.clamp-device-rssi{font-size:28rpx;color:#e74c3c}
.clamp-device-rssi.rssi-good{color:#28a745}
/* 线路电流大字卡 (实时5s刷新) —— 白底深字，去掉渐变 */
.clamp-big-card{background:#fff;border-radius:32rpx;padding:24rpx;margin-bottom:12rpx}
.clamp-big-head{display:flex;align-items:center;justify-content:center;position:relative;margin-bottom:8rpx}
.clamp-big-label{font-size:24rpx;color:#666}
.clamp-big-value{display:block;font-size:96rpx;font-weight:bold;color:#1a1a1a;line-height:1.15}
/* 右上角徽标组：无回包告警 + 采集状态（原来只有采集状态，绝对定位在右上） */
.clamp-big-badges{position:absolute;right:0;top:0;display:flex;align-items:center;gap:8rpx}
.clamp-warn-badge{font-size:20rpx;color:#fff;background:#d9534f;border-radius:20rpx;padding:4rpx 14rpx;font-weight:500}
/* 状态解释条：说明「为什么计量/损耗是 --」，避免误判成算法坏了 */
.clamp-hint-warn{margin-top:12rpx;font-size:22rpx;line-height:1.5;color:#a05a00;background:#fff8e6;border-radius:10rpx;padding:10rpx 14rpx}
.clamp-rec-badge{font-size:20rpx;color:#666;background:#f0f0f0;border-radius:20rpx;padding:4rpx 16rpx}
.clamp-rec-badge.on{background:#fde8d7;color:#e67e22;font-weight:500}
/* 窃电分析三栏：浅灰底小卡，数值在上、标签在下；损耗超限才变红 */
.clamp-three-cols{display:flex;gap:16rpx;margin-top:20rpx}
.clamp-col-card{flex:1;background:#f5f6f8;border-radius:20rpx;padding:16rpx 8rpx;display:flex;flex-direction:column;align-items:center;justify-content:center}
.clamp-col-value{font-size:38rpx;font-weight:bold;line-height:1;color:#1a1a1a}
.clamp-col-label{font-size:22rpx;color:#999;margin-top:8rpx}
.clamp-col-line{color:#185FA5}
.clamp-col-meter{color:#1a1a1a}
.clamp-col-loss{color:#1a1a1a}
.clamp-col-loss.clamp-loss-danger{color:#e74c3c}
.clamp-chart-card{background:#fff;border-radius:32rpx;padding:20rpx;margin-bottom:30rpx;overflow:hidden}
.clamp-chart-title{font-size:26rpx;color:#666;margin-bottom:16rpx;text-align:center}
.clamp-chart-canvas{width:100%;height:200px;display:block;background-color:#fff}
/* DOM X 轴 与 Y 轴 标题 样式 */
.clamp-chart-wrapper{display:flex;align-items:flex-start}
.clamp-y-title{width:40rpx;display:flex;align-items:center;justify-content:center;font-size:14rpx;color:#666;transform:rotate(-90deg);transform-origin:center;flex-shrink:0;margin-right:6rpx}
.clamp-canvas-area{position:relative;flex:1}
.clamp-x-axis{width:100%;display:flex;justify-content:space-between;box-sizing:border-box;height:28px;align-items:center;margin-top:4px}
.clamp-x-tick{font-size:24rpx;color:#666}
/* 固定区控制面板：只剩「开始采集 / 全量抄读」一行，padding 由 24 收到 20rpx */
.clamp-control-card{background:#fff;border-radius:32rpx;padding:20rpx;margin-bottom:0}
/* 下沉到滚动区的次级控制卡片。必须声明在 .clamp-control-card 之后，
   否则同优先级下它的 margin-bottom:0 会覆盖这里的 20rpx */
.clamp-secondary-controls{margin-bottom:20rpx}
.clamp-period-row{display:flex;justify-content:space-between;align-items:center;margin-bottom:20rpx;font-size:28rpx}
.clamp-period-input{width:150rpx;border:2rpx solid #ddd;border-radius:16rpx;padding:16rpx;text-align:center}
.clamp-btn.clamp-btn-save{background:#2563EB;margin:0 0 0 16rpx;padding:4rpx 8rpx;font-size:28rpx;border-radius:6rpx;color:#fff;border:none;flex:none}
.clamp-btn-save::after{border:none}
.clamp-btn-row{display:flex;gap:16rpx}
.clamp-btn-row + .clamp-btn-row{margin-top:16rpx}
.clamp-btn{flex:1;margin:0;height:72rpx;line-height:72rpx;font-size:26rpx;border-radius:14rpx;color:#fff;border:none;padding:0}
.clamp-btn::after{border:none}
.clamp-btn[disabled]{opacity:.45}
.clamp-btn-start{background:#2563EB}
.clamp-btn-stop{background:#e74c3c}
.clamp-btn-export{background:#2563EB}
.clamp-btn-clear{background:#95a5a6}
.clamp-no-connect{text-align:center;padding:40rpx;color:#e74c3c;font-size:26rpx}

/* ========== 计量电流样式 ========== */
.clamp-meter-section{background:#fff;border-radius:32rpx;padding:24rpx;margin-bottom:30rpx}
.clamp-meter-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:16rpx}
.clamp-meter-section-title{font-size:28rpx;font-weight:600}
.clamp-meter-count{font-size:24rpx;color:#999}
.clamp-meter-table{width:100%}
.clamp-meter-table-head{display:flex;align-items:center;padding:14rpx 0;border-bottom:2rpx solid #eee;margin-bottom:8rpx}
.clamp-meter-table-head .th-addr{flex:0 0 180rpx;font-size:22rpx;color:#999;text-align:center}
.clamp-meter-table-head .th-proto{flex:0 0 70rpx;font-size:22rpx;color:#999;text-align:center}
.clamp-meter-table-head .th-val{flex:1;font-size:22rpx;color:#999;text-align:center}
.clamp-meter-table-head .th-act{flex:0 0 80rpx;font-size:22rpx;color:#999;text-align:center}
.clamp-meter-row{display:flex;align-items:center;padding:14rpx 0;border-bottom:1rpx solid #f5f5f5}
.clamp-meter-row.row-alt{background:#fafafa}
.clamp-meter-row .td-addr{flex:0 0 180rpx;font-size:24rpx;text-align:center;font-family:monospace}
.clamp-meter-row .td-proto{flex:0 0 70rpx;font-size:22rpx;text-align:center;color:#27ae60}
.clamp-meter-row .td-proto.proto-698{color:#1D4ED8}
.clamp-meter-row .td-val{flex:1;font-size:24rpx;text-align:center;color:#333;font-weight:500}
.btn-meter-read{flex:0 0 80rpx;font-size:22rpx;background:#2563EB;color:#fff;border:none;border-radius:8rpx;padding:6rpx 0;margin:0}
.btn-meter-read::after{border:none}
.clamp-btn-readall{flex:1;background:#fff;color:#2563EB;border:2rpx solid #2563EB;line-height:68rpx;box-sizing:border-box;margin:0}
.clamp-btn-readall::after{border:none}
.clamp-btn-clear-res{flex:1;background:#95a5a6;margin:0}
.clamp-btn-clear-res::after{border:none}
.clamp-meter-empty{text-align:center;padding:40rpx 20rpx;color:#999;font-size:26rpx}
.clamp-meter-hint{display:block;font-size:22rpx;color:#bbb;margin-top:8rpx}
/* 全量抄读进度 */
.clamp-btn-readall.clamp-btn-reading{background:#1d4ed8;color:#fff;border-color:#1d4ed8}
.clamp-read-progress{height:8rpx;background:#eef2f7;border-radius:4rpx;margin:0 0 14rpx;overflow:hidden}
.clamp-read-progress-bar{height:100%;background:#2563EB;border-radius:4rpx;transition:width .3s ease}
/* 状态角标列 */
.clamp-meter-table-head .th-status{flex:0 0 40rpx}
.clamp-meter-row .td-status{flex:0 0 40rpx;text-align:center;font-size:26rpx;line-height:1}
.td-status.st-ok{color:#16a34a}
.td-status.st-fail{color:#dc2626;font-weight:600}
.td-status.st-pending{color:#cbd5e1}
</style>
