import { describe, expect, it } from 'vitest';
import { translateString } from './zhRuntime';

describe('zh-CN runtime translation', () => {
  it('translates core static UI strings and preserves outer whitespace', () => {
    expect(translateString('Dashboard')).toBe('仪表盘');
    expect(translateString('  Storage  ')).toBe('  存储  ');
    expect(translateString('Sign in')).toBe('登录');
  });

  it('translates dynamic pattern strings', () => {
    expect(translateString('Consoles (4)')).toBe('控制台画面 (4)');
    expect(translateString('Hard Disk (scsi0)')).toBe('硬盘 (scsi0)');
    expect(translateString('3 of 5 running')).toBe('3 / 5 运行中');
    expect(translateString('Storage local-lvm is 88% full')).toBe('存储 local-lvm 已使用 88%');
    expect(translateString('Cluster health: Healthy')).toBe('集群健康状态：健康');
    expect(translateString('Type ENABLE to confirm')).toBe('请输入 ENABLE 以确认');
  });

  it('leaves identifiers and unknown non-UI strings untouched', () => {
    expect(translateString('pdd-windows')).toBe('pdd-windows');
    expect(translateString('192.168.6.20')).toBe('192.168.6.20');
    expect(translateString('VM 100')).toBe('VM 100');
  });
});
