import assert from 'node:assert/strict';
import {
  parseNodeInfo22,
  parseNodeInfo2A,
  parseNetworkInfo31
} from '../common/parse-node-info.js';
import { buildV2Frame, verifyV2Frame, calcV2Checksum } from '../common/meter-protocol.js';

const meterMac = [0x00, 0x15, 0x81, 0x91, 0x40, 0x64];
const block = new Uint8Array(33);
block[9] = 0x01; block[10] = 0x02; block[11] = 0x03;          // NID
block.set(meterMac, 13);                                        // MAC
block[19] = 30;                                                 // SNR
block[20] = 200;                                                // RSSI
block[25] = 3;                                                  // 层级
block[27] = 95;                                                 // 路径成功率
block[29] = 88; block[30] = 77;                                 // 与 PCO 成功率 / 下行成功率

// ── 0x22 国网：1 个节点 ──
const data22 = new Uint8Array(1 + 33);
data22[0] = 1;
data22.set(block, 1);
let r = parseNodeInfo22(data22, 'guowang');
assert.equal(r.meta.nodeCount, 1);
assert.equal(r.nodes.length, 1);
assert.equal(r.nodes[0].mac, '001581914064');
assert.equal(r.nodes[0].nid, '010203');
assert.equal(r.nodes[0].snr, 30);
assert.equal(r.nodes[0].rssi, 200);
assert.equal(r.nodes[0].level, 3);
assert.equal(r.nodes[0].successRate, 95);
assert.equal(r.nodes[0].pcoSuccess, 88);
assert.equal(r.nodes[0].pcoDownSuccess, 77);
assert.equal(r.meta.meterCount, 1);

// 长度不足：声明 1 个节点但数据域装不下 33B 块 → 整帧拒收
const short = parseNodeInfo22(data22.slice(0, 20), 'guowang');
assert.equal(short.nodes.length, 0);
assert.equal(short.meta.rejected, 'len-mismatch');

// 非 12 位 BCD 地址（含 A-F）不作为电表
const badMac = new Uint8Array(1 + 33);
badMac[0] = 1;
badMac.set(block, 1);
badMac[14] = 0xAA;
const filtered = parseNodeInfo22(badMac, 'guowang');
assert.equal(filtered.nodes.length, 0);
assert.equal(filtered.meta.meterCount, 0);

// ── 0x2A 国网：状态 01 + 33B 结构体 ──
const data2A = new Uint8Array(1 + 33);
data2A[0] = 0x01;
data2A.set(block, 1);
r = parseNodeInfo2A(data2A, 'guowang');
assert.equal(r.meta.status, 1);
assert.equal(r.nodes.length, 1);
assert.equal(r.nodes[0].mac, '001581914064');
assert.equal(parseNodeInfo2A(new Uint8Array([0xFF]), 'guowang').nodes.length, 0);

// ── 0x31 国网网络信息：状态 02 + 网络数 1 + 15B 块 ──
const data31 = new Uint8Array(2 + 15);
data31[0] = 0x02;
data31[1] = 1;
const b = 2;
data31[b] = 0x11; data31[b + 1] = 0x22; data31[b + 2] = 0x33;   // NID
data31[b + 3] = 7;                                               // 序号
data31.set([0x02, 0x00, 0x11, 0x22, 0x33, 0x44], b + 4);        // CCO MAC
data31[b + 10] = 25;                                             // SNR
data31[b + 11] = 180;                                            // RSSI
data31[b + 12] = 2;                                              // 调制
data31[b + 13] = 1;                                              // 信道
data31[b + 14] = 3;                                              // 频段
const net = parseNetworkInfo31(data31, 'guowang');
assert.equal(net.meta.queryStatus, 2);
assert.equal(net.networks.length, 1);
assert.equal(net.networks[0].nid, '112233');
assert.equal(net.networks[0].seqNo, 7);
assert.equal(net.networks[0].ccoMacFormatted, '02:00:11:22:33:44');
assert.equal(net.networks[0].rssiRaw, 180);
assert.equal(net.networks[0].freqBand, 3);

// ── V2 组帧自带 CS，verifyV2Frame 必须一次通过（预防重复追加 CS） ──
const frame = buildV2Frame(0x22, [0xFF]);
assert.deepEqual(verifyV2Frame(frame), { ok: true, reason: '', funcCode: 0x22, dataLen: 1 });
assert.equal(frame[frame.length - 1], 0x88);
assert.equal(frame[frame.length - 1], calcV2Checksum(frame.slice(0, -1)));
console.log('0x22 / 0x2A / 0x31 解析与 V2 组帧校验通过');
