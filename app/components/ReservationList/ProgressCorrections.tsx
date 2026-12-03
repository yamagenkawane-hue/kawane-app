"use client";
import { useRef, useState, type FormEvent } from "react";
import supabase from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import styles from "../OutsourceTransferDialog/page.module.css";
import rowStyles from "./page.module.css";

type Kind = "move" | "receipt" | "rename";
type Choice = { id: string; label: string; available: number; unreturned?: number; originalLoss?: number };
const actions: Record<Kind,string> = {move:"工程を戻す", receipt:"外注戻りを取り消す", rename:"ロットNo訂正"};

export default function ProgressCorrections({postId,orderNo}: {postId:string;orderNo:string}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef({signature:"",key:""});
  const busy = useRef(false);
  const [choices,setChoices] = useState<Record<Kind,Choice[]>>({move:[],receipt:[],rename:[]});
  const [kind,setKind] = useState<Kind>("move");
  const [target,setTarget] = useState("");
  const [quantity,setQuantity] = useState("");
  const [newNo,setNewNo] = useState("");
  const [error,setError] = useState("");
  const [history,setHistory] = useState<{id:string;created_at:string;actor_name:string;detail:string;quantity:number|null}[]>([]);
  const [loading,setLoading] = useState(false);
  const selected = choices[kind].find(item=>item.id===target);
  const restoredLoss = selected && Number(quantity)===selected.unreturned ? selected.originalLoss || 0 : 0;
  function choose(item?: Choice) {
    setTarget(item?.id || "");
    setQuantity(item ? String(item.available) : "");
    setNewNo("");
  }
  async function open() {
    if (busy.current) return;
    dialog.current?.showModal();
    setError(""); setLoading(true); busy.current=true;
    try {
      const [moves, receipts, lots, corrections] = await Promise.all([
        fetchAllRows((a,b)=>supabase.from("progress_reversible_moves").select("id,lot_no,source_name,dest_name,created_at,available,start_id,unreturned,original_loss").eq("post_id",postId).gt("available",0).order("created_at",{ascending:false}).order("id").range(a,b)),
        fetchAllRows((a,b)=>supabase.from("outsource_receipts").select("id,returned_date,remaining").eq("post_id",postId).gt("remaining",0).order("returned_date").order("id").range(a,b)),
        fetchAllRows((a,b)=>supabase.from("lots").select("id,lot_no").eq("post_id",postId).or("deleted.is.null,deleted.eq.false").order("lot_no").order("id").range(a,b)),
        fetchAllRows((a,b)=>supabase.from("progress_corrections").select("id,created_at,actor_name,detail,quantity").eq("post_id",postId).order("created_at",{ascending:false}).order("id").range(a,b)),
      ]);
      if(moves.error || receipts.error || lots.error || corrections.error) throw moves.error || receipts.error || lots.error || corrections.error;
      setHistory(corrections.data);
      const rows = {
        move:moves.data.map(m=>({id:m.id,label:[m.start_id?"製造開始取消":"工程戻し",m.lot_no,new Date(m.created_at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"}),m.dest_name+" → "+m.source_name].join(" ／ "),available:m.available,unreturned:Number(m.unreturned),originalLoss:m.original_loss})),
        receipt:receipts.data.map(r=>({id:r.id,label:r.returned_date+" ／ 製造待ち → 外注中",available:r.remaining})),
        rename:lots.data.map(l=>({id:l.id,label:l.lot_no,available:0})),
      };
      setChoices(rows); setKind("move"); choose(rows.move[0]);
    } catch(cause) {
      setHistory([]); setChoices({move:[],receipt:[],rename:[]}); choose();
      setError(cause && typeof cause==="object" && "message" in cause ? String(cause.message) : "対象の取得に失敗しました");
    } finally { busy.current=false; setLoading(false); }
  }
  async function submit(event:FormEvent) {
    event.preventDefault();
    if(busy.current || !selected) return;
    const detail = kind==="rename" ? selected.label+" → "+newNo.trim() : selected.label+" ／ "+quantity+"個";
    const lossMessage = restoredLoss ? `\n移動時に差し引いた${restoredLoss}個も前工程に戻ります。` : "";
    if(!window.confirm(orderNo+" ／ "+detail+lossMessage+"\nこの内容で確定しますか？")) return;
    const payload={p_post:postId,p_kind:kind,p_target:target,p_quantity:kind==="rename"?null:Number(quantity),p_new_no:kind==="rename"?newNo.trim():null};
    const signature=JSON.stringify(payload);
    if(request.current.signature!==signature) request.current={signature,key:crypto.randomUUID()};
    busy.current=true; setLoading(true); setError("");
    try {
      const {error}=await supabase.rpc("correct_progress",{...payload,p_key:request.current.key});
      if(error) throw new Error(error.message);
      window.location.reload();
    } catch(cause) {
      setError(cause instanceof Error?cause.message:"登録できませんでした");
      busy.current=false; setLoading(false);
    }
  }
  return <>
    <button type="button" className={rowStyles.editQuantityButton} onClick={open}>工程戻し・訂正</button>
    <dialog ref={dialog} className={styles.dialog} aria-label="工程戻し・訂正" onCancel={e=>{if(busy.current)e.preventDefault();}}>
      <form onSubmit={submit}>
        <h2>工程戻し・訂正</h2><p>注番 {orderNo}</p>
        <fieldset disabled={loading} className={styles.fields}>
          <label>操作<select value={kind} onChange={e=>{const k=e.target.value as Kind;setKind(k);choose(choices[k][0]);setError("")}}>
            {Object.entries(actions).map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></label>
          <label>対象<select required value={target} onChange={e=>choose(choices[kind].find(c=>c.id===e.target.value))}>
            {!choices[kind].length && <option value="">対象なし</option>}
            {choices[kind].map(c=><option key={c.id} value={c.id}>{c.label}{kind!=="rename" && " ／ 戻せる数量 "+c.available+"個"}</option>)}</select></label>
          {selected && (kind==="rename" ? <label>訂正後のロットNo<input required value={newNo} onChange={e=>setNewNo(e.target.value)}/></label>
            : <label>戻す数量<input type="number" required min={1} max={selected.available} value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>)}
        </fieldset>
        {!loading && !error && !selected && kind==="move" && <p>戻せる移動はありません。先の工程に進んだ数量は、直近の移動から順に戻してください。出荷・引当済みの数量は、先に該当する出荷・引当の取消が必要です。</p>}
        {history.length>0 && <details><summary>この受注の訂正履歴（{history.length}件）</summary><ul>
          {history.map(row=><li key={row.id}>{new Date(row.created_at).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})} ／ {row.actor_name} ／ {row.detail}{row.quantity!==null && " ／ "+row.quantity+"個"}</li>)}
        </ul></details>}
        {error && <p role="alert">{error}</p>}
        <div className={styles.actions}><button type="button" disabled={loading} onClick={()=>dialog.current?.close()}>閉じる</button>
          <button type="submit" disabled={loading || !selected}>確認</button></div>
      </form>
    </dialog>
  </>;
}
