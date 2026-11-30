"use client";

import { useOrderCancellation } from "@/app/components/OrderCancellation/useOrderCancellation";
import React, {
  type MouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useAppAuth } from "@/app/components/AuthProvider/AuthProvider";
import supabase from "../../lib/supabase";
import styles from "./page.module.css";
import { CustomerMaster, InventoryAllocation, PostData } from "@/app/type";
import { buildShippedAmountMap } from "@/lib/orderVisibility";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { plannedStartDateError, scheduledShippingDate } from "@/lib/orderEntry";
import { buildOrderManufacturingLots, type ManufacturingLot } from "@/lib/orderManufacturingLots";
import {
  buildFinalProcessCompletionMap,
  buildOrderProcessProgressMap,
  buildOutsourceStatusMap,
  buildProductionResultProgressMap,
  createEmptyProcessProgress,
  sumProcessLogs,
} from "@/app/utills/processProgress";

type AdjustedPost = PostData & {
  transferSource: string;
  shippingScheduledDate: string;
  shippingDateOverride: string;
  scheduledDate?: string;
  allocatedAmount: number;
  allocationConfirmed: boolean;
  availableInventoryAmount: number;
  shippedAmount: number;
  hasProcessProgress: boolean;
  manufacturingLots: ManufacturingLot[];
};

const POST_SELECT_COLUMNS =
  "id,delete,shipment_closed_at,order_no,lot_no,planned_start_date,product_code,product_name,customer_name,order_amount,remaining_amount,status,completion_scheduled_date,delivery_date,shipping_date_override,remark";

const CUSTOMER_SELECT_COLUMNS =
  "id,customer_name,shipping_offset_days,note";

const ALLOCATION_SELECT_COLUMNS =
  "id,post_id,inventory_item_id,product_code,lot_no,allocated_amount,shipped_amount,confirmed_at";

const customerNameCollator = new Intl.Collator("ja", {
  numeric: true,
  sensitivity: "base",
});

const getCustomerSortKey = (customerName: string) =>
  customerName
    .trim()
    .replaceAll(/\s+/g, "")
    .replaceAll("株式会社", "かぶしきがいしゃ")
    .replaceAll("有限会社", "ゆうげんがいしゃ")
    .replaceAll("合同会社", "ごうどうがいしゃ")
    .replaceAll("合資会社", "ごうしがいしゃ")
    .replaceAll("合名会社", "ごうめいがいしゃ");

const compareCustomerName = (a: string, b: string) =>
  customerNameCollator.compare(getCustomerSortKey(a), getCustomerSortKey(b));

const OrdersPage = () => {
  const {profile}=useAppAuth();
  const [posts, setPosts] = useState<AdjustedPost[]>([]);
  const [loadingPostId, setLoadingPostId] = useState("");
  const [sortMode, setSortMode] = useState<"delivery" | "customer">("delivery");
  const [editingPostId, setEditingPostId] = useState("");
  const [editingPost, setEditingPost] = useState<AdjustedPost | null>(null);
  const [isDraggingTable, setIsDraggingTable] = useState(false);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const dragStartXRef = useRef(0);
  const dragStartScrollLeftRef = useRef(0);

  const startTableDrag = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;

    if (target.closest("a, button, input, select, textarea")) {
      return;
    }

    const scrollElement = tableScrollRef.current;

    if (!scrollElement) {
      return;
    }

    setIsDraggingTable(true);
    dragStartXRef.current = event.clientX;
    dragStartScrollLeftRef.current = scrollElement.scrollLeft;
  };

  const moveTableDrag = (event: MouseEvent<HTMLDivElement>) => {
    const scrollElement = tableScrollRef.current;

    if (!isDraggingTable || !scrollElement) {
      return;
    }

    event.preventDefault();
    scrollElement.scrollLeft =
      dragStartScrollLeftRef.current - (event.clientX - dragStartXRef.current);
  };

  const stopTableDrag = () => {
    setIsDraggingTable(false);
  };

  const formatAllocationSource = useCallback((allocations: InventoryAllocation[]) => {
    if (allocations.length === 0) return "-";
    return allocations
      .map((allocation) => `${allocation.lotNo}（${allocation.allocatedAmount}個）`)
      .join(" / ");
  }, []);

  const fetchPosts = useCallback(async () => {
    try {
      const [
        postResult,
        customerResult,
        allocationResult,
        inventoryResult,
        shipmentResult,
        orderProcessResult,
        productionResult,
        eligibilityResult,
        lotResult,
        lotProductionResult,
      ] = await Promise.all([
          fetchAllRows((from, to) => supabase.from("v_posts_with_master").select(POST_SELECT_COLUMNS).is("shipment_closed_at", null).order("id").range(from, to)),
          fetchAllRows((from, to) => supabase.from("customer_master").select(CUSTOMER_SELECT_COLUMNS).order("id").range(from, to)),
          fetchAllRows((from, to) => supabase
            .from("v_inventory_allocations_with_master")
            .select(ALLOCATION_SELECT_COLUMNS).order("id").range(from, to)),
          fetchAllRows((from, to) => supabase
            .from("v_inventory_items_with_master")
            .select("product_code,current_stock,allocated_stock").order("id").range(from, to)),
          fetchAllRows((from, to) => supabase
            .from("v_shipments_with_master")
            .select("post_id,order_no,quantity")
            .or("cancelled.is.null,cancelled.eq.false").order("id").range(from, to)),
          fetchAllRows((from, to) => supabase
            .from("v_order_processes_with_master")
            .select(
              "id,post_id,process_name,process_order,planned_amount,completed_amount,completed_date,subcontractor_id,outsource_status,outsource_sent_date,outsource_returned_date",
            ).order("id").range(from, to)),
          fetchAllRows((from, to) => supabase
            .from("v_production_results_with_master")
            .select("post_id,process_name,date,amount").order("id").range(from, to)),
          fetchAllRows((from, to) => supabase.from("v_order_allocation_eligibility")
            .select("post_id,has_process_progress").order("post_id").range(from, to)),
          fetchAllRows((from,to)=>supabase.from("lots").select("id,post_id,lot_no,material_lot_no")
            .or("deleted.is.null,deleted.eq.false").order("id").range(from,to)),
          fetchAllRows((from,to)=>supabase.from("production_results").select("lot_id,post_id,order_process_id,amount")
            .not("lot_id","is",null).gt("amount",0).order("id").range(from,to)),
        ]);

      const { data, error } = postResult;

      if (error) throw error;
      if (customerResult.error) throw customerResult.error;
      if (allocationResult.error) throw allocationResult.error;
      if (inventoryResult.error) throw inventoryResult.error;
      if (shipmentResult.error) throw shipmentResult.error;
      if (orderProcessResult.error) throw orderProcessResult.error;
      if (productionResult.error) throw productionResult.error;
      if (eligibilityResult.error) throw eligibilityResult.error;
      if (lotResult.error) throw lotResult.error;
      if (lotProductionResult.error) throw lotProductionResult.error;
      const manufacturingLotMap=buildOrderManufacturingLots(lotResult.data||[],lotProductionResult.data||[],orderProcessResult.data||[]);
      const eligibilityMap = new Map((eligibilityResult.data || []).map(row => [row.post_id, row.has_process_progress]));

      const customerList: CustomerMaster[] = (customerResult.data || []).map(
        (row) => ({
          id: row.id,
          customerName: row.customer_name || "",
          shippingOffsetDays: row.shipping_offset_days || 0,
          note: row.note || "",
        }),
      );

      const allocations: InventoryAllocation[] = (
        allocationResult.data || []
      ).map((row) => ({
        id: row.id,
        postId: row.post_id || "",
        inventoryItemId: row.inventory_item_id || null,
        productCode: row.product_code || "",
        lotNo: row.lot_no || "",
        allocatedAmount: Number(row.allocated_amount || 0),
        shippedAmount: Number(row.shipped_amount || 0),
        confirmedAt: row.confirmed_at || "",
      }));

      const allocationMap = allocations.reduce(
        (acc: Record<string, InventoryAllocation[]>, allocation) => {
          acc[allocation.postId] = acc[allocation.postId] || [];
          acc[allocation.postId].push(allocation);
          return acc;
        },
        {},
      );

      const availableInventoryMap = new Map<string, number>();
      for (const row of inventoryResult.data || []) {
        const productCode = row.product_code || "";
        const currentStock = Number(row.current_stock || 0);
        const allocatedStock = Number(row.allocated_stock || 0);
        availableInventoryMap.set(
          productCode,
          (availableInventoryMap.get(productCode) || 0) +
            Math.max(0, currentStock - allocatedStock),
        );
      }

      const shippedMap = buildShippedAmountMap(data || [], shipmentResult.data || []);

      const processProgressMap = buildOrderProcessProgressMap(
        orderProcessResult.data || [],
      );
      const finalProcessCompletionMap = buildFinalProcessCompletionMap(
        orderProcessResult.data || [],
      );
      const productionResultMap = buildProductionResultProgressMap(
        productionResult.data || [],
      );
      const outsourceStatusMap = buildOutsourceStatusMap(
        orderProcessResult.data || [],
      );

      const rawData = (data || []).map((row) => {
        const processProgress =
          processProgressMap.get(row.id) || createEmptyProcessProgress();
        const productionProgress =
          productionResultMap.get(row.id) || createEmptyProcessProgress();
        const manufacturingLogs =
          processProgress.manufacturingLogs.length > 0
            ? processProgress.manufacturingLogs
            : productionProgress.manufacturingLogs;
        const cleaningLogs =
          processProgress.cleaningLogs.length > 0
            ? processProgress.cleaningLogs
            : productionProgress.cleaningLogs;
        const inspectionLogs =
          processProgress.inspectionLogs.length > 0
            ? processProgress.inspectionLogs
            : productionProgress.inspectionLogs;
        const measurementLogs =
          processProgress.measurementLogs.length > 0
            ? processProgress.measurementLogs
            : productionProgress.measurementLogs;
        const packagingLogs =
          processProgress.packagingLogs.length > 0
            ? processProgress.packagingLogs
            : productionProgress.packagingLogs;
        const manufacturingAmount = sumProcessLogs(manufacturingLogs);
        const cleaningAmount = sumProcessLogs(cleaningLogs);
        const inspectionAmount = sumProcessLogs(inspectionLogs);
        const measurementAmount = sumProcessLogs(measurementLogs);
        const packagingAmount = Math.max(
          sumProcessLogs(packagingLogs),
          finalProcessCompletionMap.get(row.id) || 0,
        );
        const shippedAmount = shippedMap.get(row.id) || 0;
        let status = row.status || "未着手";
        if (shippedAmount >= Number(row.order_amount || 0) && Number(row.order_amount || 0) > 0) {
          status = "出荷OK";
        } else if (outsourceStatusMap.has(row.id)) {
          status = outsourceStatusMap.get(row.id) || status;
        } else if (packagingAmount >= Number(row.order_amount || 0) && Number(row.order_amount || 0) > 0) {
          status = "梱包完了";
        } else if (packagingAmount > 0) {
          status = "梱包中";
        } else if (measurementAmount > 0) {
          status = "計量中";
        } else if (inspectionAmount > 0) {
          status = "検査中";
        } else if (cleaningAmount > 0) {
          status = "洗浄中";
        } else if (manufacturingAmount > 0) {
          status = "製造中";
        }

        return {
          id: row.id,
          delete: row.delete || false,
          orderNo: row.order_no || "",
          lotNo: row.lot_no || "",
          productCode: row.product_code || "",
          productName: row.product_name || "",
          customerName: row.customer_name || "",
          orderAmount: row.order_amount || 0,
          remainingAmount: Math.max(0, Number(row.order_amount || 0) - shippedAmount),
          status,
          plannedStartDate: row.planned_start_date || "",
          completionScheduledDate:
            row.completion_scheduled_date || row.delivery_date || "",
          deliveryDate: row.delivery_date || "",
          shippingDateOverride: row.shipping_date_override || "",
          remark: row.remark || "",
          manufacturingAmount: sumProcessLogs(manufacturingLogs),
          cleaningAmount: sumProcessLogs(cleaningLogs),
          inspectionAmount: sumProcessLogs(inspectionLogs),
          measurementAmount: sumProcessLogs(measurementLogs),
          packagingAmount,
          manufacturingLogs,
          cleaningLogs,
          inspectionLogs,
          measurementLogs,
          packagingLogs,
        };
      });

      // =========================
      // 注残があるものだけ
      // =========================

      const filtered = rawData.filter((post) => {
        if (post.delete) return false;
        const shippedAmount = shippedMap.get(post.id) || 0;
        return shippedAmount < post.orderAmount;
      });

      // =========================
      // 納期順（同一納期は得意先昇順）
      // =========================

      filtered.sort((a, b) => {
        const deliveryCompare =
          new Date(a.deliveryDate).getTime() -
          new Date(b.deliveryDate).getTime();
        if (deliveryCompare !== 0) return deliveryCompare;
        return compareCustomerName(a.customerName, b.customerName);
      });

      const adjusted: AdjustedPost[] = filtered.map((post) => {
        const ownRemaining = post.orderAmount - (shippedMap.get(post.id) || 0);
        const customer = customerList.find(
          (item) => item.customerName === post.customerName,
        );
        const shippingScheduledDate = scheduledShippingDate(
          post.deliveryDate,
          customer?.shippingOffsetDays, post.shippingDateOverride,
        );
        const postAllocations = allocationMap[post.id] || [];
        const allocatedAmount = postAllocations.reduce(
          (sum, allocation) => sum + Math.max(0, allocation.allocatedAmount - allocation.shippedAmount),
          0,
        );
        const shippedAmount = shippedMap.get(post.id) || 0;
        const availableInventoryAmount = availableInventoryMap.get(
          post.productCode || "",
        ) || 0;

        return {
          ...post,
          remainingAmount: Math.max(0, ownRemaining),
          shippingScheduledDate,
          transferSource: formatAllocationSource(postAllocations),
          allocatedAmount,
          allocationConfirmed: postAllocations.length > 0,
          availableInventoryAmount,
          shippedAmount,
          // Fail closed if eligibility cannot be resolved for a concurrently added order.
          hasProcessProgress: eligibilityMap.get(post.id) !== false,
          manufacturingLots: manufacturingLotMap.get(post.id)||[],
        };
      });

      const visiblePosts = adjusted
        .filter(
          (post) =>
            post.shippedAmount < post.orderAmount &&
            (post.remainingAmount > 0 || post.allocationConfirmed)
        );

      setPosts(visiblePosts);
    } catch (error) {
      console.error(error);
      alert("データ取得失敗");
    }
  }, [formatAllocationSource]);

  useEffect(() => {
    const loadPosts = async () => {
      await fetchPosts();
    };

    void loadPosts();
  }, [fetchPosts]);

  const handleConfirmAllocation = async (post: AdjustedPost) => {
    if (post.hasProcessProgress) {
      alert("工程進捗があるため在庫引当できません。未着手の受注のみ引当できます。");
      return;
    }
    if (post.allocationConfirmed) return;
    if (!confirm(`${post.orderNo} の在庫引当を確定しますか？`)) return;

    try {
      setLoadingPostId(post.id);
      const { error } = await supabase.rpc("confirm_inventory_allocation", {
        p_post_id: post.id,
      });

      if (error) throw error;
      await fetchPosts();
      alert("在庫引当を確定しました");
    } catch (error) {
      console.error(error);
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "在庫引当の確定に失敗しました";
      alert(
        message,
      );
    } finally {
      setLoadingPostId("");
    }
  };

  const { openCancellation, cancellationDialog } = useOrderCancellation(fetchPosts);
  const handleDeleteOrder = (post: AdjustedPost) => {
    if (profile?.manager) openCancellation([{ id: post.id, label: `${post.orderNo} / ${post.productName}` }]);
  };

  const sortedPosts = [...posts].sort((a, b) => {
    if (sortMode === "customer") {
      const customerCompare = compareCustomerName(a.customerName, b.customerName);
      if (customerCompare !== 0) return customerCompare;
    }

    const deliveryCompare =
      new Date(a.deliveryDate).getTime() - new Date(b.deliveryDate).getTime();
    if (deliveryCompare !== 0) return deliveryCompare;
    return compareCustomerName(a.customerName, b.customerName);
  });

  const startEdit = (post: AdjustedPost) => {
    setEditingPostId(post.id);
    setEditingPost({ ...post });
  };

  const updateEditingPost = (field: keyof AdjustedPost, value: string | number) => {
    setEditingPost((current) =>
      current ? { ...current, [field]: value } : current,
    );
  };

  const handleSaveOrder = async () => {
    if (!editingPost) return;
    const dateError = plannedStartDateError(editingPost.plannedStartDate || "", editingPost.completionScheduledDate, editingPost.deliveryDate);
    if (dateError) { alert(dateError); return; }

    const { error } = await supabase
      .from("posts")
      .update({
        order_no: editingPost.orderNo,
        product_name: editingPost.productName,
        customer_name: editingPost.customerName,
        order_amount: Number(editingPost.orderAmount || 0),
        planned_start_date: editingPost.plannedStartDate || null,
        completion_scheduled_date:
          editingPost.completionScheduledDate || editingPost.deliveryDate || null,
        delivery_date: editingPost.deliveryDate || null,
        shipping_date_override: editingPost.shippingDateOverride || null,
        remark: editingPost.remark || "",
        updated_at: new Date().toISOString(),
      })
      .eq("id", editingPost.id);

    if (error) {
      alert(error.message || "受注の保存に失敗しました");
      return;
    }

    setEditingPostId("");
    setEditingPost(null);
    await fetchPosts();
  };

  return (
    <div className={styles.container}>
      {cancellationDialog}
      {/* ヘッダー */}
      <div className={styles.headerArea}>
        <Link href="/" className={styles.backButton}>
          ← トップへ戻る
        </Link>

        <h1 className={styles.title}>注残管理一覧</h1>
        {profile?.manager && <Link href="/orders/history" className={`${styles.backButton} ${styles.historyButton}`}>誤登録取消履歴</Link>}
      </div>

      <div className={styles.sortArea}>
        <span>並び替え</span>
        <button
          className={sortMode === "delivery" ? styles.activeSortButton : styles.sortButton}
          onClick={() => setSortMode("delivery")}
        >
          納期順
        </button>
        <button
          className={sortMode === "customer" ? styles.activeSortButton : styles.sortButton}
          onClick={() => setSortMode("customer")}
        >
          得意先順
        </button>
      </div>

      {/* テーブル */}
      <div
        ref={tableScrollRef}
        className={`${styles.tableWrapper} ${
          isDraggingTable ? styles.draggingTable : ""
        }`}
        onMouseDown={startTableDrag}
        onMouseLeave={stopTableDrag}
        onMouseMove={moveTableDrag}
        onMouseUp={stopTableDrag}
      >
        <table className={styles.table}>
          <thead>
            <tr>
              <th>注番</th>
              <th>ロットNo</th>
              <th>製品名</th>
              <th>得意先</th>
              <th>受注数</th>
              <th>完成数</th>
              <th>注残</th>
              <th>振替ロット</th>
              <th>状態</th>
              <th>開始予定</th>
              <th>完了予定日</th>
              <th>納期</th>
              <th>出荷予定日</th>
              <th>在庫引当</th>
              <th>編集</th>
              <th>削除</th>
            </tr>
          </thead>

          <tbody>
            {sortedPosts.map((post) => {
              const editing = editingPostId === post.id && editingPost;
              const today = new Date();
              today.setHours(0, 0, 0, 0);

              const delivery = new Date(post.deliveryDate);
              delivery.setHours(0, 0, 0, 0);

              const diffDays = Math.ceil(
                (delivery.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
              );

              let rowClass = "";

              if (diffDays <= 3 && post.remainingAmount > 0) {
                rowClass = styles.dangerRow;
              } else if (diffDays <= 7 && post.remainingAmount > 0) {
                rowClass = styles.warningRow;
              }

              return (
                <tr key={post.id} className={rowClass}>
                  <td>
                    {editing ? (
                      <input
                        className={styles.tableInput}
                        value={editingPost.orderNo}
                        onChange={(e) => updateEditingPost("orderNo", e.target.value)}
                      />
                    ) : (
                      post.orderNo
                    )}
                  </td>
                  <td>
                    {(post.manufacturingLots||[]).length>0?<ul className={styles.lotList}>
                      {post.manufacturingLots.map(lot=><li key={lot.id}>
                        <Link href={`/lots/${lot.id}`}>{lot.lotNo}</Link>
                        {lot.materialLotNo&&<small>材料ロット：{lot.materialLotNo}</small>}
                      </li>)}
                    </ul>:"-"}
                  </td>
                  <td>
                    {editing ? (
                      <input
                        className={styles.tableInput}
                        value={editingPost.productName}
                        onChange={(e) => updateEditingPost("productName", e.target.value)}
                      />
                    ) : (
                      post.productName
                    )}
                  </td>
                  <td>
                    {editing ? (
                      <input
                        className={styles.tableInput}
                        value={editingPost.customerName}
                        onChange={(e) => updateEditingPost("customerName", e.target.value)}
                      />
                    ) : (
                      post.customerName
                    )}
                  </td>
                  <td>
                    {editing ? (
                      <input
                        className={styles.tableInput}
                        inputMode="numeric"
                        value={editingPost.orderAmount}
                        onChange={(e) => updateEditingPost("orderAmount", Number(e.target.value))}
                      />
                    ) : (
                      post.orderAmount
                    )}
                  </td>
                  <td>{post.packagingAmount || 0}</td>
                  <td className={styles.remaining}>{post.remainingAmount}</td>
                  <td>{post.transferSource}</td>
                  <td>{post.status}</td>
                  <td>
                    {editing ? (
                      <input className={styles.tableInput} type="date" aria-label="開始予定"
                        value={editingPost.plannedStartDate || ""}
                        onChange={event => updateEditingPost("plannedStartDate", event.target.value)} />
                    ) : (post.plannedStartDate || "-")}
                  </td>
                  <td>
                    {editing ? (
                      <input
                        className={styles.tableInput}
                        type="date"
                        value={editingPost.completionScheduledDate || ""}
                        onChange={(e) =>
                          updateEditingPost("completionScheduledDate", e.target.value)
                        }
                      />
                    ) : (
                      post.completionScheduledDate || "-"
                    )}
                  </td>
                  <td>
                    {editing ? (
                      <input
                        className={styles.tableInput}
                        type="date"
                        value={editingPost.deliveryDate || ""}
                        onChange={(e) => updateEditingPost("deliveryDate", e.target.value)}
                      />
                    ) : (
                      post.deliveryDate
                    )}
                  </td>
                  <td>{editing ? (
                    <>
                      <input className={styles.tableInput} type="date" aria-label="出荷予定日"
                        value={editingPost.shippingDateOverride}
                        onChange={event => updateEditingPost("shippingDateOverride", event.target.value)} />
                      <small>空欄で自動計算</small>
                    </>
                  ) : post.shippingScheduledDate || "-"}</td>
                  <td>
                    {post.allocationConfirmed ? (
                      <span className={styles.confirmedBadge}>確定済み</span>
                    ) : post.hasProcessProgress ? (
                      <div className={styles.allocationBlocked}>
                        <button className={styles.confirmButton} disabled title="工程進捗があるため在庫引当できません">
                          引当不可
                        </button>
                        <small>工程進捗あり</small>
                      </div>
                    ) : post.availableInventoryAmount > 0 ? (
                      <button
                        className={styles.confirmButton}
                        disabled={loadingPostId === post.id}
                        onClick={() => handleConfirmAllocation(post)}
                      >
                        {loadingPostId === post.id ? "処理中" : "確定"}
                      </button>
                    ) : (
                      <span className={styles.noInventoryText}>在庫なし</span>
                    )}
                  </td>
                  <td>
                    {editing ? (
                      <div className={styles.actionArea}>
                        <button className={styles.confirmButton} onClick={handleSaveOrder}>
                          保存
                        </button>
                        <button
                          className={styles.deleteButton}
                          onClick={() => {
                            setEditingPostId("");
                            setEditingPost(null);
                          }}
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        className={styles.editButton}
                        onClick={() => startEdit(post)}
                      >
                        編集
                      </button>
                    )}
                  </td>
                  <td>
                    <button
                      className={styles.deleteButton}
                      disabled={!profile?.manager}
                      title={!profile?.manager?"管理者のみ操作できます":undefined}
                      onClick={() => handleDeleteOrder(post)}
                    >
                      誤登録取消
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default OrdersPage;
