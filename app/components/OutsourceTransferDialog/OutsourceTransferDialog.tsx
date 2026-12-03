"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { type OutsourceTransferDates, validateOutsourceTransferDates } from "@/lib/outsourceTransfer";
import styles from "./page.module.css";
import type { OutsourceRemainder } from "@/lib/outsourceRemainders";

export type OutsourceTransferRequest = {
  lotId: string;
  lotNo: string;
  orderProcessId: string;
  processName: string;
  quantity: number;
  dates: OutsourceTransferDates;
  idempotencyKey: string;
  firstOrderNo?: string;
  isRemainder?: boolean;
  schedules?: OutsourceRemainder[];
  availableNewQuantity?: number;
};

type Props = {
  manufacturingNext?: boolean;
  editReturnQuantity?: boolean;
  request: OutsourceTransferRequest;
  today: string;
  onCancel: () => void;
  onSubmit: (amount: number, dates: OutsourceTransferDates, scheduleId?: string, returnedLotNo?: string) => Promise<void>;
};

export default function OutsourceTransferDialog({ request, today, onCancel, onSubmit, editReturnQuantity = false, manufacturingNext = false }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const [returnedLotNo, setReturnedLotNo] = useState("");
  const savingRef = useRef(false);
  const [dates, setDates] = useState(request.dates);
  const [amount, setAmount] = useState(String(request.isRemainder?Math.min(request.quantity,request.schedules?.[0]?request.schedules[0].quantity-request.schedules[0].movedAmount:request.availableNewQuantity||0):request.quantity));
  const [scheduleId,setScheduleId]=useState(request.schedules?.[0]?.id||"");
  const selectedSchedule=request.schedules?.find(item=>item.id===scheduleId);
  const registeredDates=selectedSchedule?{sentDate:selectedSchedule.sentDate,expectedDate:selectedSchedule.expectedDate,returnedDate:selectedSchedule.returnedDate}
    : request.isRemainder?{sentDate:"",expectedDate:"",returnedDate:""}:request.dates;
  const maxQuantity=request.isRemainder?Math.min(request.quantity,selectedSchedule?selectedSchedule.quantity-selectedSchedule.movedAmount:request.availableNewQuantity||0):request.quantity;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    if (editReturnQuantity) quantityRef.current?.focus();
    return () => { dialog?.close(); };
  }, [editReturnQuantity]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingRef.current) return;
    const quantity = Number(amount);
    const message = validateOutsourceTransferDates(dates, today);
    if (message) { setError(message); return; }
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > maxQuantity) {
      setError(`移動数量は1〜${maxQuantity}の整数で入力してください。`);
      return;
    }
    if (request.firstOrderNo && !manufacturingNext && dates.returnedDate && !returnedLotNo.trim()) {
      setError("戻った製品のロットNoを入力してください。");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      await onSubmit(quantity, dates, scheduleId||undefined, returnedLotNo.trim());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "外注日程の登録・工程移動に失敗しました。");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const fields = [
    ["sentDate", "出し日"], ["expectedDate", "予定日（戻り予定日）"], ["returnedDate", "実績日（戻り日）"],
  ] as const;

  return (
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="outsource-transfer-title"
      onCancel={event => { event.preventDefault(); if (!savingRef.current) onCancel(); }}>
      <form onSubmit={submit}>
        <h2 id="outsource-transfer-title">{request.isRemainder?"残数分の外注日程を登録":"外注日程を登録"}</h2>
        <p>{request.firstOrderNo || request.lotNo} ／ {request.processName}</p>
        <p>{manufacturingNext ? "出し日だけで保存できます。戻り日と数量を登録すると製造待ちになります。ロットNoは製造開始時に入力します。" : "出し日のみでも登録できます。予定日は任意です。戻り日（実績日）を入力して登録すると次工程へ移動します。登録済みの日付は引き継ぎます。"}</p>
        <fieldset disabled={saving} className={styles.fields}>
          {request.isRemainder&&<label><span>対象の追加日程</span>
            <select value={scheduleId} onChange={event=>{
              const id=event.target.value,item=request.schedules?.find(row=>row.id===id);
              setScheduleId(id);setDates(item?{sentDate:item.sentDate,expectedDate:item.expectedDate,returnedDate:item.returnedDate}:{sentDate:"",expectedDate:"",returnedDate:""});
              setAmount(String(Math.min(request.quantity,item?item.quantity-item.movedAmount:request.availableNewQuantity||0)));setError("");
            }}>
              {(request.schedules||[]).map(item=><option key={item.id} value={item.id}>追加{item.sequence}回目：未移動{item.quantity-item.movedAmount}個／出し日 {item.sentDate||"未登録"}</option>)}
              {(request.availableNewQuantity||0)>0&&<option value="">新しい残数分の日程</option>}
            </select>
          </label>}
          {fields.map(([key, label]) => (
            <label key={key}>
              <span>{label}{registeredDates[key] ? "（登録済み）" : ""}</span>
              <input type="date" required={key === "sentDate" || (editReturnQuantity && key === "returnedDate")} value={dates[key]} readOnly={Boolean(registeredDates[key])}
                max={key === "expectedDate" ? undefined : today}
                min={key === "sentDate" ? undefined : dates.sentDate || undefined}
                onChange={event => setDates(previous => ({ ...previous, [key]: event.target.value }))} />
            </label>
          ))}
          {request.firstOrderNo && !manufacturingNext && dates.returnedDate && <label><span>ロットNo</span>
            <input required value={returnedLotNo} onChange={event => setReturnedLotNo(event.target.value)} />
          </label>}
          <label><span>{manufacturingNext ? "戻った数量" : "数量（戻り日登録時の移動数量）"}</span>
            <input ref={quantityRef} type="number" required min={1} max={maxQuantity} step={1} value={amount}
              onChange={event => setAmount(event.target.value)} />
          </label>
        </fieldset>
        <p className={styles.note}>{dates.returnedDate ? "戻り日（実績日）を作業日として記録し、入力数量を次工程へ移動します。" : "戻り日が未入力のため、日程のみ保存します。実績や工程数量は変更しません。"}</p>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.actions}>
          <button type="button" disabled={saving} onClick={onCancel}>キャンセル</button>
          <button type="submit" disabled={saving}>{saving ? "登録中…" : "登録"}</button>
        </div>
      </form>
    </dialog>
  );
}
