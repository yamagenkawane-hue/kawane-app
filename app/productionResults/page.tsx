"use client";
import FirstOutsourceForm from "./FirstOutsourceForm";

import { isOutsourceTransfer } from "@/lib/outsourceTransfer";
import { ensureOrderRoute } from "@/lib/ensureOrderRoute";
import { authFetch } from "@/lib/auth/client";
import { fetchAllRows } from "@/lib/fetchAllRows";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { manufacturingPostId, productionResultErrorComment } from "@/lib/manufacturingIdentity";
import Numpad from "@/app/components/Numpad/Numpad";
import supabase from "@/lib/supabase";
import {
  OrderProcess,
  PostData,
  ProcessResult,
  ProductionSchedule,
} from "@/app/type";
import styles from "./page.module.css";

const postScheduleId = (postId: string) => `post:${postId}`;
const missingRouteMessage = "この製品の工程が未登録です。「マスタ設定」→「製品工程マスタ」で対象製品の工程を登録してから、進捗管理で納期をもう一度クリックしてください。";

const SCHEDULE_SELECT_COLUMNS =
  "id,post_id,product_id,order_no,customer_name,product_name,press_number,lot_no,plan_amount,press_completed_amount,press_completed_date,created_at,updated_at";

const POST_SELECT_COLUMNS =
  "id,product_id,customer_id,order_no,lot_no,product_code,product_name,customer_name,order_amount,remaining_amount,status,delivery_date,delete,shipment_closed_at";

const ORDER_PROCESS_SELECT_COLUMNS =
  "id,post_id,product_id,customer_id,product_process_id,order_no,product_code,product_name,customer_name,process_name,process_order,overlap_days,planned_amount,completed_amount,completed_date,subcontractor_id,subcontractor_name,outsource_sent_date,outsource_expected_return_date,outsource_returned_date,outsource_status,outsource_note,locked,created_at,updated_at";

const RESULT_SELECT_COLUMNS =
  "id,post_id,schedule_id,lot_id,order_process_id,process_name,date,amount,created_at";

const isPostScheduleId = (id: string) => id.startsWith("post:");

const mapScheduleRow = (row: Record<string, unknown>): ProductionSchedule => ({
  id: String(row.id || ""),
  postId: row.post_id ? String(row.post_id) : "",
  productId: row.product_id ? String(row.product_id) : "",
  orderNo: String(row.order_no || ""),
  customerName: String(row.customer_name || ""),
  productName: String(row.product_name || ""),
  pressNumber: String(row.press_number || ""),
  lotNo: String(row.lot_no || ""),
  planAmount: Number(row.plan_amount || 0),
  pressCompletedAmount: Number(row.press_completed_amount || 0),
  pressCompletedDate: String(row.press_completed_date || ""),
  createdAt: String(row.created_at || ""),
  updatedAt: String(row.updated_at || ""),
});

const mapPostRow = (row: Record<string, unknown>): PostData => ({
  id: String(row.id || ""),
  productId: row.product_id ? String(row.product_id) : "",
  customerId: row.customer_id ? String(row.customer_id) : "",
  orderNo: String(row.order_no || ""),
  lotNo: String(row.lot_no || ""),
  productCode: String(row.product_code || ""),
  productName: String(row.product_name || ""),
  customerName: String(row.customer_name || ""),
  orderAmount: Number(row.order_amount || 0),
  remainingAmount: Number(row.remaining_amount || row.order_amount || 0),
  status: String(row.status || ""),
  deliveryDate: String(row.delivery_date || ""),
});

const mapPostToSchedule = (row: Record<string, unknown>): ProductionSchedule => ({
  id: postScheduleId(String(row.id || "")),
  postId: String(row.id || ""),
  productId: row.product_id ? String(row.product_id) : "",
  orderNo: String(row.order_no || ""),
  customerName: String(row.customer_name || ""),
  productName: String(row.product_name || ""),
  pressNumber: String(row.product_code || ""),
  lotNo: String(row.lot_no || ""),
  planAmount: Number(row.remaining_amount || row.order_amount || 0),
  pressCompletedAmount: 0,
  pressCompletedDate: "",
  createdAt: String(row.created_at || ""),
  updatedAt: String(row.updated_at || ""),
});

const mapOrderProcessRow = (row: Record<string, unknown>): OrderProcess => ({
  id: String(row.id || ""),
  postId: String(row.post_id || ""),
  productId: row.product_id ? String(row.product_id) : "",
  customerId: row.customer_id ? String(row.customer_id) : "",
  productProcessId: row.product_process_id ? String(row.product_process_id) : "",
  orderNo: String(row.order_no || ""),
  productCode: String(row.product_code || ""),
  productName: String(row.product_name || ""),
  customerName: String(row.customer_name || ""),
  processName: String(row.process_name || ""),
  processOrder: Number(row.process_order || 0),
  overlapDays: Number(row.overlap_days || 0),
  plannedAmount: Number(row.planned_amount || 0),
  completedAmount: Number(row.completed_amount || 0),
  completedDate: String(row.completed_date || ""),
  subcontractorId: row.subcontractor_id ? String(row.subcontractor_id) : null,
  subcontractorName: String(row.subcontractor_name || ""),
  outsourceSentDate: String(row.outsource_sent_date || ""),
  outsourceExpectedReturnDate: String(row.outsource_expected_return_date || ""),
  outsourceReturnedDate: String(row.outsource_returned_date || ""),
  outsourceStatus: String(row.outsource_status || "not_sent"),
  outsourceNote: String(row.outsource_note || ""),
  locked: Boolean(row.locked || false),
  createdAt: String(row.created_at || ""),
  updatedAt: String(row.updated_at || ""),
});

const mapResultRow = (row: Record<string, unknown>): ProcessResult => ({
  id: String(row.id || ""),
  postId: String(row.post_id || ""),
  scheduleId: String(row.schedule_id || ""),
  lotId: String(row.lot_id || ""),
  orderProcessId: String(row.order_process_id || ""),
  processId: String(row.order_process_id || row.process_name || ""),
  processName: String(row.process_name || ""),
  date: String(row.date || ""),
  amount: Number(row.amount || 0),
  createdAt: String(row.created_at || ""),
});

const filterSchedulesByActivePosts = (
  scheduleRows: ProductionSchedule[],
  postRows: PostData[],
) => {
  const activePostIds = new Set(postRows.map((post) => post.id).filter(Boolean));
  const activeOrderNos = new Set(postRows.map((post) => post.orderNo).filter(Boolean));

  return scheduleRows.filter((schedule) => {
    if (schedule.postId && activePostIds.has(schedule.postId)) return true;
    if (schedule.orderNo && activeOrderNos.has(schedule.orderNo)) return true;
    return false;
  });
};

function ProductionResultsContent() {
  const router = useRouter();
  const [externalMasters, setExternalMasters] = useState(new Set<string>());
  const [masterKinds, setMasterKinds] = useState(new Map<string,string>());
  const [schedules, setSchedules] = useState<ProductionSchedule[]>([]);
  const [orderProcesses, setOrderProcesses] = useState<OrderProcess[]>([]);
  const [posts, setPosts] = useState<PostData[]>([]);
  const [results, setResults] = useState<ProcessResult[]>([]);
  const [resultLotNumbers, setResultLotNumbers] = useState<Record<string, string>>({});
  const [scheduleId, setScheduleId] = useState("");
  const [orderProcessId, setOrderProcessId] = useState("");
  const [lotNo, setLotNo] = useState("");
  const [materialLotNo, setMaterialLotNo] = useState("");
  const [date, setDate] = useState(() => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }));
  const [amount, setAmount] = useState<number | "">("");
  const [loading, setLoading] = useState(false);
  const [numpadOpen, setNumpadOpen] = useState(false);
  const [lotComment, setLotComment] = useState("");
  const [routeNotice, setRouteNotice] = useState("");
  const queryAppliedRef = useRef(false);
  const [receipts,setReceipts] = useState<{target_id:string; returned_date:string; remaining:number}[]>([]);
  const registrationRequestRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const selectedSchedule = useMemo(
    () => schedules.find((item) => item.id === scheduleId),
    [scheduleId, schedules],
  );

  const selectedPostId = useMemo(
    () => selectedSchedule ? manufacturingPostId(selectedSchedule, posts) : "",
    [posts, selectedSchedule],
  );

  const selectedScheduleOrderProcesses = useMemo(
    () =>
      orderProcesses
        .filter((item) => item.postId === selectedPostId)
        .sort((a, b) => a.processOrder - b.processOrder),
    [orderProcesses, selectedPostId],
  );

  const selectedOrderProcess = useMemo(
    () => orderProcesses.find((item) => item.id === orderProcessId),
    [orderProcessId, orderProcesses],
  );

  const isFirstProcess = selectedOrderProcess?.processOrder === 1;

  const selectableOrderProcesses = useMemo(
    () =>
      selectedScheduleOrderProcesses.filter(
        (process) => process.processOrder === 1,
      ),
    [selectedScheduleOrderProcesses],
  );

  useEffect(() => {
    const firstProcess = selectableOrderProcesses[0];
    let timer: number | undefined;

    if (!firstProcess) {
      if (orderProcessId) {
        timer = window.setTimeout(() => setOrderProcessId(""), 0);
      }
      return () => {
        if (timer) window.clearTimeout(timer);
      };
    }

    if (orderProcessId !== firstProcess.id) {
      timer = window.setTimeout(() => setOrderProcessId(firstProcess.id), 0);
    }

    return () => {
      if (timer) window.clearTimeout(timer);
    };
  }, [orderProcessId, selectableOrderProcesses]);

  const getProcessAvailableAmount = (target: OrderProcess) => {
    return Math.max(
      0,
      Number(target.plannedAmount || 0) - Number(target.completedAmount || 0),
    );
  };

  const findPostIdForSchedule = useCallback(
    (schedule: ProductionSchedule, postList = posts) => manufacturingPostId(schedule, postList),
    [posts],
  );

  const fetchOrderProcesses = useCallback(async () => {
    const { data, error } = await fetchAllRows((from, to) => supabase
      .from("v_order_processes_with_master")
      .select(ORDER_PROCESS_SELECT_COLUMNS)
      .order("process_order", { ascending: true }).order("id").range(from, to));

    if (error) throw error;

    const mappedProcesses = (data || []).map(mapOrderProcessRow);
    setOrderProcesses(mappedProcesses);
    return mappedProcesses;
  }, []);

  const ensureOrderProcesses = useCallback(
    async (schedule: ProductionSchedule, postList = posts) => {
      const postId = findPostIdForSchedule(schedule, postList);
      if (!postId) throw new Error("対象の受注が見つかりません");

      const existingProcesses = orderProcesses.filter(
        (process) => process.postId === postId,
      );
      if (existingProcesses.length > 0) return true;

      await ensureOrderRoute(supabase, postId);

      const refreshed = await fetchOrderProcesses();
      return refreshed.some(process => process.postId === postId);
    },
    [fetchOrderProcesses, findPostIdForSchedule, orderProcesses, posts],
  );

  const fetchData = async () => {
    try {
      setLoading(true);

      const [
        scheduleResult,
        dailyScheduleResult,
        orderProcessResult,
        postResult,
        resultResult, externalRoutes, waiting,
      ] =
        await Promise.all([
          fetchAllRows((from, to) => supabase
            .from("v_production_schedules_with_master")
            .select(SCHEDULE_SELECT_COLUMNS)
            .order("created_at", { ascending: false }).order("id").range(from, to)),
          authFetch("/api/daily-production"),
          fetchAllRows((from, to) => supabase
            .from("v_order_processes_with_master")
            .select(ORDER_PROCESS_SELECT_COLUMNS)
            .order("process_order", { ascending: true }).order("id").range(from, to)),
          fetchAllRows((from, to) => supabase.from("v_posts_with_master").select(POST_SELECT_COLUMNS).is("shipment_closed_at", null).order("id").range(from, to)),
          supabase
            .from("v_production_results_with_master")
            .select(RESULT_SELECT_COLUMNS)
            .order("created_at", { ascending: false })
            .limit(30),
          fetchAllRows((from,to) => supabase.from("product_processes").select("id,process_master(outsourcing,process_id)").order("id").range(from,to)),
          fetchAllRows((from,to) => supabase.from("outsource_receipts").select("target_id,returned_date,remaining").gt("remaining",0).order("id").range(from,to)),
        ]);

      if (waiting.error) throw waiting.error;
      setReceipts(waiting.data);
      if (externalRoutes.error) throw externalRoutes.error;
      const external = new Set<string>();
      const kinds = new Map<string,string>();
      for (const row of externalRoutes.data) {
        const master = Array.isArray(row.process_master) ? row.process_master[0] : row.process_master;
        if (master?.outsourcing) external.add(row.id);
        if (master?.process_id) kinds.set(row.id, master.process_id);
      }
      setExternalMasters(external);
      setMasterKinds(kinds);
      if (scheduleResult.error) throw scheduleResult.error;
      if (!dailyScheduleResult.ok) {
        throw new Error("daily production fetch failed");
      }
      if (orderProcessResult.error) throw orderProcessResult.error;
      if (postResult.error) throw postResult.error;
      if (resultResult.error) throw resultResult.error;
      const resultLotIds = [...new Set((resultResult.data || []).map((row) => String(row.lot_id || "")).filter(Boolean))];
      const resultLots = resultLotIds.length
        ? await supabase.from("lots").select("id,lot_no").in("id", resultLotIds)
        : { data: [], error: null };
      if (resultLots.error) throw resultLots.error;
      setResultLotNumbers(Object.fromEntries((resultLots.data || []).map((row) => [row.id, row.lot_no])));


      const dailyRows: Record<string, unknown>[] = await dailyScheduleResult.json();
      // A due-date click targets an open order even before it appears on the daily plan.
      const orderNo = new URLSearchParams(window.location.search).get("orderNo");
      const linkedOrder = postResult.data?.find(row =>
        row.order_no === orderNo && row.delete !== true && Number(row.remaining_amount) > 0
      );
      const availableRows = linkedOrder && !dailyRows.some(row => row.id === linkedOrder.id)
        ? [...dailyRows, linkedOrder]
        : dailyRows;
      const activePosts: PostData[] = availableRows
        .filter((row: Record<string, unknown>) => row.delete !== true)
        .map(mapPostRow);
      const activePostIds = new Set(activePosts.map((post) => post.id));
      const dailySchedules = availableRows
        .filter((row: Record<string, unknown>) => row.delete !== true)
        .map(mapPostToSchedule);
      const manualSchedules = (scheduleResult.data || []).map(mapScheduleRow);

      setSchedules([
        ...dailySchedules,
        ...filterSchedulesByActivePosts(manualSchedules, activePosts),
      ]);
      setOrderProcesses(
        (orderProcessResult.data || [])
          .map(mapOrderProcessRow)
          .filter((process) => activePostIds.has(process.postId)),
      );
      setPosts(activePosts);
      setResults((resultResult.data || []).map(mapResultRow));
    } catch (error) {
      console.error(error);
      alert("製造実績データの取得に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const loadData = async () => {
      await fetchData();
    };

    void loadData();
  }, []);

  useEffect(() => {
    if (queryAppliedRef.current || schedules.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const orderNo = params.get("orderNo");
    if (!orderNo) return;

    const matchedSchedule = schedules.find(
      (schedule) => schedule.orderNo === orderNo,
    );
    if (!matchedSchedule) return;

    queryAppliedRef.current = true;
    window.setTimeout(() => {
      setScheduleId(matchedSchedule.id);
      setOrderProcessId("");
      setLotNo(matchedSchedule.lotNo || "");
      setMaterialLotNo("");

      void (async () => {
        try {
          setLoading(true);
          if (!(await ensureOrderProcesses(matchedSchedule))) {
            setRouteNotice(missingRouteMessage);
            alert(missingRouteMessage);
          }
        } catch (error) {
          console.error(error);
          const message = "受注の工程予定を準備できませんでした。画面を再読み込みしてください。";
          setRouteNotice(message);
          alert(message);
        } finally {
          setLoading(false);
        }
      })();
    }, 0);
  }, [ensureOrderProcesses, schedules]);

  let returnedManufacturing: OrderProcess | undefined;
  let returnedOutsourceContent = null;
  if (selectedOrderProcess && selectedOrderProcess.postId === selectedPostId && (externalMasters.has(selectedOrderProcess.productProcessId || "") ||
    isOutsourceTransfer({ process_name: selectedOrderProcess.processName, subcontractor_id: selectedOrderProcess.subcontractorId }))) {
    const next = selectedScheduleOrderProcesses[1];
    const kind = masterKinds.get(next?.productProcessId || "");
    const manufacturingNext = Boolean(next && !externalMasters.has(next.productProcessId || "") &&
      !isOutsourceTransfer({process_name: next.processName, subcontractor_id: next.subcontractorId}) &&
      (["manufacturing","cleaning","inspection","measurement","packaging"].includes(kind || "")
        ? kind === "manufacturing" : /製造|プレス/.test(next.processName)));
    const registeringReturnedLot = manufacturingNext && new URLSearchParams(window.location.search).get("mode") === "manufacturing";
    if (!registeringReturnedLot && (selectedOrderProcess.plannedAmount <= 0 || selectedOrderProcess.completedAmount < selectedOrderProcess.plannedAmount)) {
      return <FirstOutsourceForm key={selectedOrderProcess.id} process={selectedOrderProcess} manufacturingNext={manufacturingNext} />;
    }
    if (manufacturingNext) {
      returnedManufacturing = next;
    } else {
      returnedOutsourceContent = <p className={styles.notice}>外注から全数量が戻りました。以降の工程は進捗管理で確認できます。</p>;
    }
  }
  const resultProcess = returnedManufacturing ?? selectedOrderProcess;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLotComment("");

    if (!selectedSchedule || !date || amount === "") {
      alert("製造予定、日付、数量を入力してください");
      return;
    }

    if (!resultProcess || !selectedPostId || resultProcess.postId !== selectedPostId) {
      alert("製造工程予定がありません。製品工程マスタを確認してください。");
      return;
    }

    try {
      setLoading(true);

      const resultAmount = Number(amount);

      if (!Number.isFinite(resultAmount) || resultAmount <= 0) {
        alert("数量は1以上で入力してください");
        return;
      }

      if (!isFirstProcess) {
        alert("実績登録画面で登録できるのは製造工程のみです。");
        return;
      }

      if (!lotNo.trim()) {
        const comment = "コメント: 製造工程ではロットNoを入力してください";
        setLotComment(comment);
        alert(comment);
        return;
      }

      const trimmedLotNo = lotNo.trim();
      const fingerprint = JSON.stringify([resultProcess.id, selectedSchedule.id, date, resultAmount, trimmedLotNo, materialLotNo.trim()]);
      if (registrationRequestRef.current?.fingerprint !== fingerprint) {
        registrationRequestRef.current = {
          fingerprint,
          key: typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
        };
      }
      const idempotencyKey = registrationRequestRef.current.key;
      const { error } = await supabase.rpc(returnedManufacturing ? "register_returned_manufacturing_result" : "register_manufacturing_lot_result", {
        p_order_process_id: resultProcess.id,
        p_schedule_id: isPostScheduleId(selectedSchedule.id)
          ? null
          : selectedSchedule.id,
        p_date: date,
        p_amount: resultAmount,
        p_lot_no: trimmedLotNo,
        p_material_lot_no: materialLotNo.trim() || null,
        p_idempotency_key: idempotencyKey,
      });

      if (error) throw error;
      registrationRequestRef.current = null;

      setAmount("");
      setLotNo("");
      setMaterialLotNo("");
      if (returnedManufacturing) {
        alert(`ロット ${trimmedLotNo} を製造欄に${resultAmount.toLocaleString("ja-JP")}個登録しました。製造が終わったら「次工程へ移動」を押してください。`);
        window.location.assign("/reservation");
      } else {
        await fetchData();
        alert("製造実績を登録しました");
        router.push("/reservation");
      }
    } catch (error) {
      console.error(error);
      const message = productionResultErrorComment(error, lotNo.trim());
      setLotComment(message);
      alert(message);
    } finally {
      setLoading(false);
    }
  };

  const getResultOrderNo = (result: ProcessResult) => {
    const postOrderNo = posts.find((post) => post.id === result.postId)?.orderNo;
    if (postOrderNo) return postOrderNo;

    const scheduleOrderNo = schedules.find(
      (schedule) =>
        schedule.id === result.scheduleId || schedule.postId === result.postId,
    )?.orderNo;

    return scheduleOrderNo || "-";
  };

  const getResultLotNo = (result: ProcessResult) => {
    if (result.lotId) return resultLotNumbers[result.lotId] || "-";
    // Legacy results have no confirmed lot. Never substitute a planned lot number.
    return "-";
  };

  return (
    <div className={styles.container}>
      <div className={styles.headerArea}>
        <Link href="/reservation" className={styles.backButton}>
          ← 進捗管理へ戻る
        </Link>
        <h1 className={styles.title}>製造実績登録</h1>
      </div>

      {selectedSchedule ? (
        <div className={styles.scheduleInfoCard}>
          <div>
            <span>注番</span>
            <strong>{selectedSchedule.orderNo || "-"}</strong>
          </div>
          <div>
            <span>取引先</span>
            <strong>{selectedSchedule.customerName || "-"}</strong>
          </div>
          <div className={styles.wideInfo}>
            <span>製品名</span>
            <strong>{selectedSchedule.productName || "-"}</strong>
          </div>
          <div>
            <span>予定数</span>
            <strong>{selectedSchedule.planAmount}</strong>
          </div>
          <div>
            <span>{returnedManufacturing ? "製造完了数" : "登録済み数"}</span>
            <strong>{returnedManufacturing?.completedAmount ?? selectedSchedule.pressCompletedAmount}</strong>
          </div>
          <div>
            <span>{returnedManufacturing ? "製造完了日" : "登録日"}</span>
            <strong>{(returnedManufacturing ? returnedManufacturing.completedDate : selectedSchedule.pressCompletedDate) || "-"}</strong>
          </div>
        </div>
      ) : (
        <div className={styles.notice}>
          進捗管理画面の納期をクリックすると、対象の製造予定が自動表示されます。
        </div>
      )}

      {returnedOutsourceContent ?? <form className={styles.formCard} onSubmit={handleSubmit}>
        {selectedOrderProcess && (
          <>
            <label className={styles.fieldGroup}>
              <span>ロットNo</span>
              <input
                className={styles.input}
                placeholder="ロットNo"
                value={lotNo}
                onChange={(e) => {
                  setLotNo(e.target.value);
                  setLotComment("");
                }}
              />
              {lotComment && (
                <span className={styles.fieldComment}>{lotComment}</span>
              )}
            </label>
            <label className={styles.fieldGroup}>
              <span>材料ロットNo</span>
              <input
                className={styles.input}
                placeholder="材料ロットNo"
                value={materialLotNo}
                onChange={(e) => setMaterialLotNo(e.target.value)}
              />
            </label>
          </>
        )}

        {routeNotice && selectedScheduleOrderProcesses.length === 0 && (
          <div className={styles.notice}>
            {routeNotice}
          </div>
        )}

        {selectedSchedule &&
          selectedScheduleOrderProcesses.length > 0 &&
          selectableOrderProcesses.length === 0 && (
            <div className={styles.notice}>
              製造実績として登録できる工程がありません。
            </div>
          )}

        {selectedOrderProcess && (
          <div className={styles.notice}>
            完了済み {resultProcess?.completedAmount} / 登録可能{" "}
            {Math.max(
              0,
              returnedManufacturing ? receipts.filter(r => r.target_id === returnedManufacturing.id && r.returned_date <= date).reduce((sum,r) => sum+r.remaining,0) : getProcessAvailableAmount(selectedOrderProcess),
            )}
          </div>
        )}

        <label className={styles.fieldGroup}>
          <span>{returnedManufacturing ? "製造開始日" : "製造日"}</span>
          <input
            className={styles.input}
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>

        <label className={styles.fieldGroup}>
          <span>数量</span>
          <input
            className={styles.input}
            inputMode="numeric"
            placeholder="数量"
            value={amount}
            onFocus={() => setNumpadOpen(true)}
            onChange={(e) =>
              setAmount(e.target.value === "" ? "" : Number(e.target.value))
            }
          />
        </label>

        <button className={styles.submitButton} type="submit" disabled={loading || !selectedOrderProcess}>
          製造実績登録
        </button>
      </form>}

      {loading && <div className={styles.loading}>読み込み中...</div>}

      <div className={styles.tableCard}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>日付</th>
              <th>工程</th>
              <th>数量</th>
              <th>ロットNo</th>
              <th>注番</th>
            </tr>
          </thead>
          <tbody>
            {results.map((result) => (
              <tr key={result.id}>
                <td>{result.date}</td>
                <td>{result.processName || result.processId}</td>
                <td>{result.amount}</td>
                <td>{getResultLotNo(result)}</td>
                <td>{getResultOrderNo(result)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Numpad
        open={numpadOpen}
        value={amount === "" ? "" : String(amount)}
        onChange={(value) => setAmount(value === "" ? "" : Number(value))}
        onClose={() => setNumpadOpen(false)}
      />
    </div>
  );
}



export default function ProductionResultsPage() {
  return <Suspense fallback={<p role="status">製造実績を読み込み中...</p>}><ProductionResultsContent /></Suspense>;
}
