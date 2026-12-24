import { useState } from 'react';
import { Coins, Plus, Trash2 } from 'lucide-react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUIStore } from '@/store/useUIStore';

export function CurrenciesSection() {
  const { locale, showToast } = useUIStore();
  const { project, exchangeRates, upsertExchangeRate, deleteExchangeRate, changeBaseCurrency } =
    useProjectStore();
  const isAr = locale === 'ar';

  const [newCode, setNewCode] = useState('');
  const [newRate, setNewRate] = useState('1');

  if (!project) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const rate = Number(newRate);
    if (!newCode.trim() || !Number.isFinite(rate) || rate <= 0) return;
    await upsertExchangeRate(newCode.trim().toUpperCase(), rate);
    setNewCode('');
    setNewRate('1');
    showToast(isAr ? 'تم حفظ سعر الصرف وإعادة الحساب' : 'Exchange rate saved & costs recalculated', 'success');
  };

  return (
    <div className="rounded-xl border border-app-border bg-app-surface p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-text-primary flex items-center gap-2">
            <Coins className="h-4 w-4 text-positive" />
            <span>{isAr ? 'العملات وأسعار الصرف' : 'Multi-Currency & Exchange Rates'}</span>
          </h2>
          <p className="text-xs text-text-muted mt-0.5">
            {isAr
              ? `جميع التكاليف تُضرب في معامل التحويل للوصول إلى العملة الأساسية (${project.baseCurrency}).`
              : `All foreign amounts multiply by Rate to Base to convert into ${project.baseCurrency}.`}
          </p>
        </div>

        <label className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-text-secondary">{isAr ? 'العملة الأساسية:' : 'Base Currency:'}</span>
          <select
            value={project.baseCurrency}
            data-testid="fx-base-currency-select"
            onChange={(e) => {
              void changeBaseCurrency(e.target.value).then(() =>
                showToast(
                  isAr ? `تم تحويل العملة الأساسية إلى ${e.target.value}` : `Base currency changed to ${e.target.value}`,
                  'success',
                ),
              );
            }}
            className="h-8 px-2.5 rounded-md border border-app-border-strong bg-app-surface-alt font-mono font-bold"
          >
            {exchangeRates.map((fx) => (
              <option key={fx.currencyCode} value={fx.currencyCode}>{fx.currencyCode}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="overflow-x-auto rounded-lg border border-app-border">
        <table className="w-full text-xs border-collapse">
          <thead className="bg-app-surface-alt border-b border-app-border text-text-muted font-semibold">
            <tr>
              <th className="py-2 px-3 text-start">{isAr ? 'العملة' : 'Currency'}</th>
              <th className="py-2 px-3 text-end">{isAr ? `معامل التحويل إلى ${project.baseCurrency}` : `1 Unit → ${project.baseCurrency}`}</th>
              <th className="py-2 px-3 text-end">{isAr ? 'الحذف' : 'Delete'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-app-border">
            {exchangeRates.map((fx) => {
              const isBase = fx.currencyCode.toUpperCase() === project.baseCurrency.toUpperCase();
              return (
                <tr key={fx.id} className="hover:bg-app-surface-alt/60">
                  <td className="py-2 px-3 font-mono font-bold text-text-primary">
                    {fx.currencyCode}
                    {isBase && (
                      <span className="ms-2 px-1.5 py-0.5 rounded bg-positive/15 text-positive text-[10px]">
                        {isAr ? 'أساسية' : 'BASE'}
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-3 text-end font-mono">
                    {isBase ? (
                      <span className="font-bold text-text-muted">1.0000</span>
                    ) : (
                      <input
                        type="number"
                        step="any"
                        min={0.00001}
                        defaultValue={fx.rateToBase}
                        onBlur={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v > 0 && v !== fx.rateToBase) {
                            void upsertExchangeRate(fx.currencyCode, v).then(() =>
                              showToast(isAr ? 'تم تحديث سعر الصرف' : 'FX rate updated', 'success'),
                            );
                          }
                        }}
                        className="w-28 h-7 px-2 text-end rounded border border-app-border-strong bg-app-surface-alt font-mono"
                      />
                    )}
                  </td>
                  <td className="py-2 px-3 text-end">
                    <button
                      type="button"
                      disabled={isBase}
                      onClick={async () => {
                        const res = await deleteExchangeRate(fx.currencyCode);
                        if (!res.ok) showToast(res.reason ?? 'Cannot delete', 'error');
                      }}
                      className="p-1 text-text-muted hover:text-critical disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <form onSubmit={handleAdd} className="flex flex-wrap gap-2 items-center text-xs">
        <input
          required
          maxLength={6}
          value={newCode}
          onChange={(e) => setNewCode(e.target.value.toUpperCase())}
          placeholder={isAr ? 'رمز العملة (مثل GBP)' : 'Code (e.g. GBP)'}
          className="w-36 h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono"
        />
        <input
          required
          type="number"
          step="any"
          min={0.00001}
          value={newRate}
          onChange={(e) => setNewRate(e.target.value)}
          placeholder={`Rate to ${project.baseCurrency}`}
          className="w-32 h-8 px-2.5 rounded border border-app-border-strong bg-app-surface-alt font-mono"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1 h-8 px-3 rounded bg-brand hover:bg-brand-hover text-white font-semibold cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{isAr ? 'إضافة عملة' : 'Add Currency'}</span>
        </button>
      </form>
    </div>
  );
}
