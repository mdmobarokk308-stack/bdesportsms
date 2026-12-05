import { TopupFulfillmentType, VoucherVaultItem } from '../types';

export interface VoucherRequirement {
  category: 'Weekly' | 'Monthly' | 'WeeklyLite' | 'LevelUp' | 'UniPinUC' | 'DiamondExact';
  count: number;
  denomination?: number;
}

export interface AuthoritativeVoucherRequirements {
  weeklyCount: number;
  monthlyCount: number;
  weeklyLiteCount: number;
  levelUpCount: number;
  uniPinUcAmount: number | null;
  uniPinUcCount: number;
  diamondExactAmount: number | null;
  diamondExactCount: number;
  totalRequired: number;
  requirements: VoucherRequirement[];
}

export interface VoucherSelectionOptions {
  fulfillmentType?: TopupFulfillmentType;
  voucherDenomination?: string;
}

export function extractUcAmount(text?: string | null): number | null {
  if (!text || typeof text !== 'string') return null;
  const normalized = text.trim();
  if (!normalized) return null;
  const ucMatch = normalized.match(/(?:^|[^a-zA-Z0-9])(\d+)\s*uc(?:\b|[^a-zA-Z0-9]|$)/i);
  if (ucMatch) {
    const num = parseInt(ucMatch[1], 10);
    return Number.isFinite(num) && num > 0 ? num : null;
  }
  const idMatch = normalized.match(/\bunipin[_\-\s]*(\d+)(?:uc)?\b/i);
  if (idMatch) {
    const num = parseInt(idMatch[1], 10);
    return Number.isFinite(num) && num > 0 ? num : null;
  }
  return null;
}

export function extractDiamondAmount(text?: string | null): number | null {
  if (!text || typeof text !== 'string') return null;
  const normalized = text.trim();
  if (!normalized) return null;
  const diaMatch = normalized.match(/(?:^|[^a-zA-Z0-9])(\d+)\s*(?:diamonds?|dm|💎)/i);
  if (diaMatch) {
    const num = parseInt(diaMatch[1], 10);
    return Number.isFinite(num) && num > 0 ? num : null;
  }
  return null;
}

export function parseVoucherCode(rawCode: string): { pin: string; serial?: string; code: string } {
  if (!rawCode || typeof rawCode !== 'string') {
    return { pin: '', code: '' };
  }
  const clean = rawCode.trim();
  const pinMatch = clean.match(/pin\s*[:=\-]?\s*([a-zA-Z0-9_\-]+)/i);
  const serialMatch = clean.match(/serial\s*[:=\-]?\s*([a-zA-Z0-9_\-]+)/i);
  const pin = pinMatch ? pinMatch[1] : clean;
  const serial = serialMatch ? serialMatch[1] : undefined;
  return { pin, serial, code: clean };
}

export function isVoucherMatchingOption(
  voucherCategory: string,
  optionName: string,
  optionId?: string,
  voucherDenomination?: string
): boolean {
  if (!voucherCategory || !optionName) return false;
  const vc = voucherCategory.toLowerCase().trim();
  const on = optionName.toLowerCase().trim();
  const oi = (optionId || '').toLowerCase().trim();
  const vd = (voucherDenomination || '').toLowerCase().trim();

  // Never treat legacy generic placeholder labels as matching any option
  if (vc === 'general' || vc === 'general voucher' || vc === 'generic') {
    return false;
  }

  // Strictly match UniPin / UC denominations first so UC vouchers never leak into Diamond UID packs
  const onUc = extractUcAmount(vd) ?? extractUcAmount(on) ?? extractUcAmount(oi);
  const vcUc = extractUcAmount(vc);
  if (onUc !== null || on.includes('unipin') || oi.includes('unipin')) {
    if (onUc === null || vcUc === null) return false;
    return vcUc === onUc;
  }
  if (vcUc !== null || vc.includes('unipin')) {
    return false;
  }

  // Pass / membership categories (strict separation between Weekly and Weekly Lite)
  if (vc.includes('lite') || vc.includes('weekly_lite')) {
    return on.includes('lite') || oi.includes('lite');
  }
  if (vc.includes('weekly')) {
    return on.includes('weekly') && !on.includes('lite');
  }
  if (vc.includes('monthly')) {
    return on.includes('monthly');
  }
  if (vc.includes('levelup') || vc.includes('level_up') || vc.includes('level up')) {
    return on.includes('level') || oi.includes('levelup');
  }

  // Exact Diamond token comparison (e.g. '115 Diamond' must NEVER match '1150 Diamond' or '25 Diamond')
  const onDia = extractDiamondAmount(on);
  const vcDia = extractDiamondAmount(vc);
  if (onDia !== null && vcDia !== null) {
    return onDia === vcDia;
  }

  return false;
}

export function getAuthoritativeVoucherRequirements(
  packageName: string,
  packageId?: string,
  voucherDenomination?: string
): AuthoritativeVoucherRequirements {
  const name = (packageName || '').toLowerCase().trim();
  const id = (packageId || '').toLowerCase().trim();
  const denom = (voucherDenomination || '').toLowerCase().trim();

  let weeklyCount = 0;
  let monthlyCount = 0;
  let weeklyLiteCount = 0;
  let levelUpCount = 0;
  let uniPinUcAmount: number | null = null;
  let uniPinUcCount = 0;
  let diamondExactAmount: number | null = null;
  let diamondExactCount = 0;

  const ucAmount = extractUcAmount(denom) ?? extractUcAmount(name) ?? extractUcAmount(id);

  if (ucAmount !== null || name.includes('unipin') || id.includes('unipin')) {
    if (ucAmount !== null) {
      const multMatch = name.match(/(?:^|\s)(\d+)\s*x\b/i);
      uniPinUcAmount = ucAmount;
      uniPinUcCount = multMatch ? Math.max(1, parseInt(multMatch[1], 10)) : 1;
    }
  } else if (name.includes('weekly') && name.includes('monthly')) {
    const weeklyMatch = name.match(/(\d+)\s*x?\s*weekly/i) || id.match(/w_?(\d+)x?/i);
    const monthlyMatch = name.match(/(\d+)\s*x?\s*monthly/i) || id.match(/m_?(\d+)x?/i);
    weeklyCount = weeklyMatch ? parseInt(weeklyMatch[1], 10) : 1;
    monthlyCount = monthlyMatch ? parseInt(monthlyMatch[1], 10) : 1;
  } else if (name.includes('weekly lite') || id.includes('weekly_lite')) {
    weeklyLiteCount = 1;
  } else if (name.includes('weekly') && !name.includes('lite')) {
    const match = name.match(/(\d+)\s*x?\s*weekly/i) || id.match(/w_?(\d+)x?/i);
    weeklyCount = match ? parseInt(match[1], 10) : 1;
  } else if (name.includes('monthly')) {
    const match = name.match(/(\d+)\s*x?\s*monthly/i) || id.match(/m_?(\d+)x?/i);
    monthlyCount = match ? parseInt(match[1], 10) : 1;
  } else if (name.includes('level up') || id.includes('levelup')) {
    levelUpCount = 1;
  } else {
    const diaAmount = extractDiamondAmount(name);
    if (diaAmount !== null) {
      const multMatch = name.match(/(?:^|\s)(\d+)\s*x\b/i);
      diamondExactAmount = diaAmount;
      diamondExactCount = multMatch ? Math.max(1, parseInt(multMatch[1], 10)) : 1;
    }
  }

  const requirements: VoucherRequirement[] = [];
  if (uniPinUcCount > 0 && uniPinUcAmount !== null) {
    requirements.push({ category: 'UniPinUC', count: uniPinUcCount, denomination: uniPinUcAmount });
  }
  if (weeklyCount > 0) requirements.push({ category: 'Weekly', count: weeklyCount });
  if (monthlyCount > 0) requirements.push({ category: 'Monthly', count: monthlyCount });
  if (weeklyLiteCount > 0) requirements.push({ category: 'WeeklyLite', count: weeklyLiteCount });
  if (levelUpCount > 0) requirements.push({ category: 'LevelUp', count: levelUpCount });
  if (diamondExactCount > 0 && diamondExactAmount !== null) {
    requirements.push({ category: 'DiamondExact', count: diamondExactCount, denomination: diamondExactAmount });
  }

  const totalRequired =
    weeklyCount +
    monthlyCount +
    weeklyLiteCount +
    levelUpCount +
    uniPinUcCount +
    diamondExactCount;

  return {
    weeklyCount,
    monthlyCount,
    weeklyLiteCount,
    levelUpCount,
    uniPinUcAmount,
    uniPinUcCount,
    diamondExactAmount,
    diamondExactCount,
    totalRequired,
    requirements,
  };
}

export function getPackageRequirement(packageName: string, packageId?: string): { category: string; count: number } {
  const reqs = getAuthoritativeVoucherRequirements(packageName, packageId);
  if (reqs.uniPinUcCount > 0 && reqs.uniPinUcAmount !== null) {
    return { category: `${reqs.uniPinUcAmount} UC`, count: reqs.uniPinUcCount };
  }
  if (reqs.weeklyCount > 0) return { category: 'Weekly', count: reqs.weeklyCount };
  if (reqs.monthlyCount > 0) return { category: 'Monthly', count: reqs.monthlyCount };
  if (reqs.weeklyLiteCount > 0) return { category: 'WeeklyLite', count: reqs.weeklyLiteCount };
  if (reqs.levelUpCount > 0) return { category: 'LevelUp', count: reqs.levelUpCount };
  if (reqs.diamondExactCount > 0 && reqs.diamondExactAmount !== null) {
    return { category: `${reqs.diamondExactAmount} Diamond`, count: reqs.diamondExactCount };
  }
  return { category: 'Unmatched', count: 0 };
}

export function selectAuthoritativeVouchersFromVault(
  packageName: string,
  packageId: string | undefined,
  vault: VoucherVaultItem[],
  options?: VoucherSelectionOptions
): {
  hasFullStock: boolean;
  selectedVouchers: VoucherVaultItem[];
  requiredCount: number;
  costInfo: string;
} {
  if (options?.fulfillmentType && options.fulfillmentType !== 'VOUCHER_CODE') {
    return {
      hasFullStock: false,
      selectedVouchers: [],
      requiredCount: 0,
      costInfo: `Blocked: fulfillmentType=${options.fulfillmentType} cannot consume voucher vault`,
    };
  }

  if (!Array.isArray(vault)) {
    return { hasFullStock: false, selectedVouchers: [], requiredCount: 0, costInfo: '' };
  }

  const requirements = getAuthoritativeVoucherRequirements(
    packageName,
    packageId,
    options?.voucherDenomination
  );

  // Fail closed when no authoritative voucher requirement could be resolved
  if (requirements.requirements.length === 0 || requirements.totalRequired <= 0) {
    return {
      hasFullStock: false,
      selectedVouchers: [],
      requiredCount: 0,
      costInfo: 'No authoritative voucher denomination matched',
    };
  }

  const selected: VoucherVaultItem[] = [];
  const usedIds = new Set<string>();

  for (const req of requirements.requirements) {
    const available = vault.filter((v) => {
      if (!v || v.isUsed || usedIds.has(v.id)) return false;
      const cat = (v.packageCategory || '').toLowerCase().trim();
      if (!cat || cat === 'general' || cat === 'general voucher' || cat === 'generic') {
        return false;
      }
      if (req.category === 'UniPinUC') {
        const vUc = extractUcAmount(cat);
        return vUc !== null && req.denomination !== undefined && vUc === req.denomination;
      }
      if (req.category === 'Weekly') {
        return extractUcAmount(cat) === null && !cat.includes('unipin') && cat.includes('weekly') && !cat.includes('lite');
      }
      if (req.category === 'Monthly') {
        return extractUcAmount(cat) === null && !cat.includes('unipin') && cat.includes('monthly');
      }
      if (req.category === 'WeeklyLite') {
        return extractUcAmount(cat) === null && !cat.includes('unipin') && cat.includes('lite');
      }
      if (req.category === 'LevelUp') {
        return extractUcAmount(cat) === null && !cat.includes('unipin') && cat.includes('level');
      }
      if (req.category === 'DiamondExact') {
        if (extractUcAmount(cat) !== null || cat.includes('unipin')) return false;
        const vDia = extractDiamondAmount(cat);
        return vDia !== null && req.denomination !== undefined && vDia === req.denomination;
      }
      return false;
    });

    if (available.length < req.count) {
      return {
        hasFullStock: false,
        selectedVouchers: [],
        requiredCount: requirements.totalRequired,
        costInfo: '',
      };
    }

    const matched = available.slice(0, req.count);
    for (const m of matched) {
      selected.push(m);
      usedIds.add(m.id);
    }
  }

  const hasFullStock = selected.length === requirements.totalRequired && requirements.totalRequired > 0;
  return {
    hasFullStock,
    selectedVouchers: hasFullStock ? selected : [],
    requiredCount: requirements.totalRequired,
    costInfo: `${selected.length} voucher(s) matched`,
  };
}

export function autoFulfillOrderFromVault(
  packageName: string,
  targetUid: string,
  orderId: string,
  vault: VoucherVaultItem[],
  packageId?: string,
  options?: VoucherSelectionOptions
): {
  deliveredVoucher?: string;
  updatedVault: VoucherVaultItem[];
} {
  if (options?.fulfillmentType && options.fulfillmentType !== 'VOUCHER_CODE') {
    return { deliveredVoucher: undefined, updatedVault: vault };
  }

  const selection = selectAuthoritativeVouchersFromVault(packageName, packageId, vault, options);
  if (!selection.hasFullStock) {
    return { deliveredVoucher: undefined, updatedVault: vault };
  }

  const usedDateStr = new Date().toLocaleString();
  const deliveredCodes: string[] = [];
  const updatedVault = vault.map((v) => {
    const isSelected = selection.selectedVouchers.some((sel) => sel.id === v.id);
    if (isSelected && !v.isUsed) {
      deliveredCodes.push(v.pin ? `${v.code}\nPIN : ${v.pin}` : v.code);
      return {
        ...v,
        isUsed: true,
        usedForUid: targetUid,
        usedForOrderId: orderId,
        usedDate: usedDateStr,
      };
    }
    return v;
  });

  return {
    deliveredVoucher: deliveredCodes.join('\n'),
    updatedVault,
  };
}

export function normalizeVouchersVault(vault: any[]): VoucherVaultItem[] {
  if (!Array.isArray(vault)) return [];
  const fallbackNow = new Date().toISOString();
  return vault
    .filter((v) => v && typeof v === 'object' && (v.code || v.pin || v.id))
    .map((v, idx) => {
      const addedTimestamp = String(v.addedDate || v.addedAt || fallbackNow);
      return {
        id: v.id || `v_${Date.now()}_${idx}`,
        code: String(v.code || v.pin || '').trim(),
        pin: v.pin ? String(v.pin).trim() : undefined,
        serial: v.serial ? String(v.serial).trim() : undefined,
        packageCategory: v.packageCategory || 'UniPin Voucher (80 UC)',
        isUsed: Boolean(v.isUsed),
        addedDate: addedTimestamp,
        addedAt: v.addedAt ? String(v.addedAt) : addedTimestamp,
        usedDate: v.usedDate,
        usedForUid: v.usedForUid,
        usedForOrderId: v.usedForOrderId,
        note: v.note ? String(v.note).trim() : undefined,
      };
    });
}

export function parseVoucherInputText(
  text: string,
  defaultCategory: string = 'UniPin Voucher (80 UC)',
  note?: string,
  explicitPin?: string
): VoucherVaultItem[] {
  if (!text || typeof text !== 'string') return [];
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const pinLines =
    typeof explicitPin === 'string' && explicitPin.trim()
      ? explicitPin.split('\n').map((l) => l.trim()).filter(Boolean)
      : [];
  const cleanNote = note && note.trim() ? note.trim() : undefined;
  const now = new Date().toISOString();

  return lines.map((line, idx) => {
    const parsed = parseVoucherCode(line);
    const pairedPin = pinLines[idx] || (pinLines.length === 1 ? pinLines[0] : undefined);
    const finalPin =
      pairedPin || (parsed.pin && parsed.pin !== parsed.code ? parsed.pin : undefined);
    return {
      id: `v_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      code: parsed.code,
      pin: finalPin,
      serial: parsed.serial,
      packageCategory: defaultCategory,
      isUsed: false,
      addedDate: now,
      addedAt: now,
      ...(cleanNote ? { note: cleanNote } : {}),
    };
  });
}

export function matchOptimalVoucher(
  packageName: string,
  packageId: string | undefined,
  vault: VoucherVaultItem[],
  options?: VoucherSelectionOptions
): VoucherVaultItem | null {
  const selection = selectAuthoritativeVouchersFromVault(packageName, packageId, vault, options);
  if (selection.hasFullStock && selection.selectedVouchers.length > 0) {
    return selection.selectedVouchers[0];
  }
  return null;
}
