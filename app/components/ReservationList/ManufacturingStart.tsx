"use client";
import { useRef, useState, type FormEvent } from "react";
import supabase from "@/lib/supabase";
import type { Post } from "@/app/type";
import styles from "../OutsourceTransferDialog/page.module.css";
import rowStyles from "./page.module.css";

type Receipt = NonNullable<Post["manufacturingReceipts"]>[number];

export default function ManufacturingStart({receipt, orderNo}: {receipt: Receipt; orderNo: string}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef({fingerprint: "", key: ""});
  const busy = useRef(false);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState("");
  const today = new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"});
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const data = new FormData(event.currentTarget);
    const payload = {p_receipt: receipt.id, p_date: String(data.get("date")), p_lot: String(data.get("lot")).trim(), p_quantity: Number(data.get("quantity"))};
    const fingerprint = JSON.stringify(payload);
    if (request.current.fingerprint !== fingerprint) request.current = {fingerprint,key:crypto.randomUUID()};
    busy.current = true;
    setSaving(true);
    try {
      const {error} = await supabase.rpc("start_returned_manufacturing",{...payload,p_key:request.current.key});
      if (error) throw new Error(error.message);
      window.location.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "製造開始を登録できませんでした");
      setSaving(false);
      busy.current = false;
    }
  }
  return <>
    <button className={rowStyles.transferButton} type="button" onClick={()=>dialog.current?.showModal()}>製造開始</button>
    <dialog className={styles.dialog} ref={dialog} aria-label="製造開始" onCancel={e=>{if(busy.current)e.preventDefault();}}>
      <form onSubmit={submit}>
        <h2>製造開始</h2><p>{orderNo} ／ 外注戻り {receipt.returnedDate} ／ 製造待ち {receipt.remaining}個</p>
        <fieldset disabled={saving} className={styles.fields}>
          <label>製造開始日<input name="date" type="date" required defaultValue={today} min={receipt.returnedDate} max={today}/></label>
          <label>ロットNo（製造開始日を使用）<input name="lot" required /></label>
          <label>開始数量<input name="quantity" type="number" required min={1} max={receipt.remaining} defaultValue={receipt.remaining}/></label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className={styles.actions}><button type="button" disabled={saving} onClick={()=>dialog.current?.close()}>キャンセル</button>
          <button type="submit" disabled={saving}>登録</button></div>
      </form>
    </dialog>
  </>;
}
