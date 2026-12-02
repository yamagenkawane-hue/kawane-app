"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  type DragEndEvent,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { fetchAllRows } from "@/lib/fetchAllRows";
import Numpad from "@/app/components/Numpad/Numpad";
import supabase from "@/lib/supabase";
import { OrderProcess } from "@/app/type";
import styles from "../masterCommon.module.css";

type RoutePost = { id: string; order_no: string; product_name: string; customer_name: string; individual: boolean };

const fetchActiveRoutes = () => fetchAllRows((from, to) =>
  supabase.from("v_active_order_routes").select("id,order_no,product_name,customer_name,individual")
    .order("order_no").order("id").range(from, to));

const ORDER_PROCESS_SELECT_COLUMNS =
  "id,post_id,product_id,customer_id,product_process_id,order_no,product_code,product_name,customer_name,process_name,process_order,overlap_days,planned_amount,completed_amount,completed_date,subcontractor_id,subcontractor_name,outsource_sent_date,outsource_expected_return_date,outsource_returned_date,outsource_status,outsource_note,locked,created_at,updated_at";

const mapOrderProcess = (row: Record<string, unknown>): OrderProcess => ({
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

type NumpadTarget = {
  id: string;
  field: "plannedAmount" | "completedAmount";
} | null;

type SortableProcessRowProps = {
  process: OrderProcess;
  readOnly: boolean;
  updateProcess: (
    id: string,
    field: keyof OrderProcess,
    value: string | number | boolean,
  ) => void;
  saveProcess: (process: OrderProcess) => void;
  deleteProcess: (id: string) => void;
  openNumpad: (target: Exclude<NumpadTarget, null>) => void;
};

const SortableProcessRow = ({
  process,
  readOnly,
  updateProcess,
  saveProcess,
  deleteProcess,
  openNumpad,
}: SortableProcessRowProps) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: process.id, disabled: readOnly });

  return (
    <tr
      ref={setNodeRef}
      className={isDragging ? styles.draggingRow : undefined}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
    >
      <td>
        <button
          className={styles.dragHandle}
          type="button"
          disabled={readOnly}
          aria-label="工程を並び替え"
          {...attributes}
          {...listeners}
        >
          移動
        </button>
      </td>
      <td>
        <span className={styles.badge}>{process.processOrder}</span>
      </td>
      <td>
        <input
          disabled={readOnly}
          className={styles.tableInput}
          value={process.processName}
          onChange={(e) =>
            updateProcess(process.id, "processName", e.target.value)
          }
        />
      </td>
      <td>
        <input
          disabled={readOnly}
          className={styles.tableInput}
          inputMode="numeric"
          value={process.plannedAmount || ""}
          onFocus={() =>
            openNumpad({ id: process.id, field: "plannedAmount" })
          }
          onChange={(e) =>
            updateProcess(process.id, "plannedAmount", Number(e.target.value || 0))
          }
        />
      </td>
      <td>{process.completedAmount}</td>
      <td>{process.completedDate || "－"}</td>
      <td>{readOnly ? "変更不可" : "未着手"}</td>
      <td className={styles.actionArea}>
        <button disabled={readOnly} className={styles.saveButton} onClick={() => saveProcess(process)}>
          保存
        </button>
        <button
          disabled={readOnly}
          className={styles.deleteButton}
          onClick={() => deleteProcess(process.id)}
        >
          削除
        </button>
      </td>
    </tr>
  );
};

function OrderProcessesContent() {
  const searchParams = useSearchParams();
  const requestedPostId = searchParams?.get("postId") || "";
  const requestedOrderNo = searchParams?.get("orderNo") || "";
  const targetKey = JSON.stringify([requestedPostId, requestedOrderNo]);
  const appliedTargetRef = useRef<string | null>(null);
  const fetchVersionRef = useRef(0);
  const [selectionMessage, setSelectionMessage] = useState("");
  const [posts, setPosts] = useState<RoutePost[]>([]);
  const [processes, setProcesses] = useState<OrderProcess[]>([]);
  const [selectedPostId, setSelectedPostId] = useState("");
  const [candidateId, setCandidateId] = useState("");
  const [boundaries, setBoundaries] = useState(new Map<string, number>());
  const [newProcessName, setNewProcessName] = useState("");
  const [loading, setLoading] = useState(false);
  const [numpadTarget, setNumpadTarget] = useState<NumpadTarget>(null);
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const selectedPost = useMemo(
    () => posts.find((post) => post.id === selectedPostId && post.individual),
    [posts, selectedPostId],
  );

  const selectedProcesses = useMemo(
    () =>
      processes
        .filter((process) => selectedPost && process.postId === selectedPost.id)
        .sort((a, b) => a.processOrder - b.processOrder),
    [processes, selectedPost],
  );

  const fetchData = useCallback(async () => {
    const version = ++fetchVersionRef.current;
    try {
      setLoading(true);
      const [postResult, processResult, started] = await Promise.all([
        fetchActiveRoutes(),
        fetchAllRows((from,to)=>supabase.from("v_order_processes_with_master").select(ORDER_PROCESS_SELECT_COLUMNS)
          .order("id").range(from,to)),
        fetchAllRows((from,to)=>supabase.from("v_order_route_started").select("post_id,last_started")
          .order("post_id").range(from,to)),
      ]);
      if (version !== fetchVersionRef.current) return;

      if (postResult.error) throw postResult.error;
      if (processResult.error) throw processResult.error;
      if (started.error) throw started.error;
      const mappedPosts = postResult.data || [];
      setPosts(mappedPosts);
      setBoundaries(new Map((started.data || []).map(row => [row.post_id, row.last_started])));
      setProcesses((processResult.data || []).map(mapOrderProcess));
      if (appliedTargetRef.current !== targetKey && (requestedPostId || requestedOrderNo)) {
        const requested = mappedPosts.find(post => requestedPostId ? post.id === requestedPostId : post.order_no === requestedOrderNo);
        appliedTargetRef.current = targetKey;
        setSelectedPostId(requested?.individual ? requested.id : "");
        setCandidateId(requested && !requested.individual ? requested.id : "");
        setSelectionMessage(requested ? "" : "指定された注番は表示対象にありません。受注を選択してください。");
      } else {
        if (!requestedPostId && !requestedOrderNo) setSelectionMessage("");
        appliedTargetRef.current = targetKey;
        setSelectedPostId(prev => mappedPosts.some(post => post.individual && post.id === prev) ? prev : "");
      }
    } catch (error) {
      if (version !== fetchVersionRef.current) return;
      console.error(error);
      alert("工程予定の取得に失敗しました");
    } finally {
      if (version === fetchVersionRef.current) setLoading(false);
    }
  }, [requestedPostId, requestedOrderNo, targetKey]);

  useEffect(() => {
    const loadData = async () => {
      await fetchData();
    };

    void loadData();
  }, [fetchData]);

  useEffect(() => {
    let active = true;
    let pending = false;
    const refreshList = async () => {
      if (document.hidden || pending) return;
      pending = true;
      const version = fetchVersionRef.current;
      try {
        const { data, error } = await fetchActiveRoutes();
        if (!active || error || version !== fetchVersionRef.current) return;
        setPosts(data);
        setSelectedPostId(id => data.some(post => post.id === id && post.individual) ? id : "");
        setCandidateId(id => data.some(post => post.id === id && !post.individual) ? id : "");
      } finally {
        pending = false;
      }
    };
    const timer = window.setInterval(refreshList, 30000);
    window.addEventListener("focus", refreshList);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshList);
    };
  }, []);

  const updateProcess = (
    id: string,
    field: keyof OrderProcess,
    value: string | number | boolean,
  ) => {
    setProcesses((prev) =>
      prev.map((process) =>
        process.id === id ? { ...process, [field]: value } : process,
      ),
    );
  };

  const currentNumpadValue = () => {
    if (!numpadTarget) return "";
    const process = processes.find((item) => item.id === numpadTarget.id);
    return process ? String(process[numpadTarget.field] || "") : "";
  };

  const handleNumpadChange = (value: string) => {
    if (!numpadTarget) return;
    updateProcess(numpadTarget.id, numpadTarget.field, Number(value || 0));
  };
  const boundary = boundaries.get(selectedPostId) ?? 0;
  const applyChange = async (action: string, args: Record<string, unknown> = {}, postId = selectedPostId) => {
    if (!postId || loading) return;
    setLoading(true);
    try {
      const { error } = await supabase.rpc("edit_individual_order_route", {
        p_post_id: postId, p_action: action, ...args,
      });
      if (error) throw error;
      if (action === "activate") {
        setSelectedPostId(postId);
        setCandidateId("");
      }
      if (action === "add") setNewProcessName("");
    } catch (error) {
      alert(error && typeof error === "object" && "message" in error ? String(error.message) : "設定の保存に失敗しました");
    } finally {
      await fetchData();
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = selectedProcesses.findIndex(
      (process) => process.id === active.id,
    );
    const newIndex = selectedProcesses.findIndex(
      (process) => process.id === over.id,
    );

    if (oldIndex < 0 || newIndex < 0) return;

    if (selectedProcesses[oldIndex].processOrder <= boundary || selectedProcesses[newIndex].processOrder <= boundary) return;
    const ids = arrayMove(selectedProcesses, oldIndex, newIndex)
      .filter(process => process.processOrder > boundary).map(process => process.id);
    void applyChange("reorder", { p_ids: ids });
  };

  const saveProcess = (process: OrderProcess) => applyChange("save", {
    p_process_id: process.id, p_name: process.processName, p_amount: process.plannedAmount,
  });
  const deleteProcess = (id: string) => {
    if (confirm("この受注の工程を削除しますか？")) void applyChange("delete", { p_process_id: id });
  };

  return (
    <div className={styles.container}>
      <div className={styles.headerArea}>
        <Link href="/masterSettings" className={styles.backButton}>
          マスタ設定へ戻る
        </Link>
        <h1 className={styles.title}>受注別工程管理（個別設定）</h1>
      </div>

      {selectionMessage && <p role="status">{selectionMessage}</p>}
      <div className={styles.formCard}>
        <div className={styles.formGrid}>
          <label>対象注番を追加
            <select className={styles.select} value={candidateId} onChange={e => setCandidateId(e.target.value)}>
              <option value="">受注を選択してください</option>
              {posts.filter(post => !post.individual).map(post => <option key={post.id} value={post.id}>
                {post.order_no} / {post.product_name} / {post.customer_name}
              </option>)}
            </select>
          </label>
          <button className={styles.addButton} disabled={!candidateId || loading}
            onClick={() => void applyChange("activate", {}, candidateId)}>対象注番を追加</button>
        </div>
      </div>
      <div className={styles.formCard}>
        <div className={styles.formGrid}>
          <label>対応中の個別設定
            <select className={styles.select} value={selectedPostId} onChange={e => setSelectedPostId(e.target.value)}>
              <option value="">対象の注番を選択してください</option>
              {posts.filter(post => post.individual).map(post => <option key={post.id} value={post.id}>
                {post.order_no} / {post.product_name} / {post.customer_name}
              </option>)}
            </select>
          </label>
          <input
            className={styles.input}
            placeholder="追加する工程名"
            value={newProcessName}
            onChange={(e) => setNewProcessName(e.target.value)}
          />
          <button className={styles.addButton} disabled={!selectedPost || !newProcessName.trim() || loading}
            onClick={() => void applyChange("add", {p_name: newProcessName})}>工程を追加</button>
        </div>
      </div>

      {loading && <div className={styles.loading}>読み込み中...</div>}

      <div className={styles.tableCard}>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <table className={styles.table}>
            <thead>
              <tr>
                <th>並替</th>
                <th>工程順</th>
                <th>工程名</th>
                <th>予定数量</th>
                <th>完了数量</th>
                <th>完了日</th>
                <th>編集状態</th>
                <th>操作</th>
              </tr>
            </thead>
            <SortableContext
              items={selectedProcesses.map((process) => process.id)}
              strategy={verticalListSortingStrategy}
            >
              <tbody>
                {selectedProcesses.map((process) => (
                  <SortableProcessRow
                    key={process.id}
                    process={process}
                    readOnly={loading || process.processOrder <= boundary}
                    updateProcess={updateProcess}
                    saveProcess={saveProcess}
                    deleteProcess={deleteProcess}
                    openNumpad={setNumpadTarget}
                  />
                ))}
              </tbody>
            </SortableContext>
          </table>
        </DndContext>
      </div>

      <Numpad
        open={Boolean(numpadTarget)}
        value={currentNumpadValue()}
        onChange={handleNumpadChange}
        onClose={() => setNumpadTarget(null)}
      />
    </div>
  );
}

export default function OrderProcessesPage() {
  return <Suspense fallback={<p role="status">受注別工程を読み込み中...</p>}><OrderProcessesContent /></Suspense>;
}
