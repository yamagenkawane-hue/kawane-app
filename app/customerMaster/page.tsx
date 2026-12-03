"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { fetchAllRows } from "@/lib/fetchAllRows";
import MasterImport from "@/app/components/MasterImport";
import supabase from "@/lib/supabase";
import { CustomerMaster } from "@/app/type";
import styles from "../masterCommon.module.css";
import { compareCustomerNames, validateCustomerReading } from "@/lib/customerSort";

const shippingOffsetOptions = Array.from({ length: 31 }, (_, index) => index);

const CUSTOMER_SELECT_COLUMNS =
  "id,customer_name,customer_name_kana,shipping_offset_days,note";

export default function CustomerMasterPage() {
  const [items, setItems] = useState<CustomerMaster[]>([]);
  const [originals, setOriginals] = useState(new Map<string, CustomerMaster>());
  const [form, setForm] = useState({
    customerName: "",
    customerNameKana: "",
    shippingOffsetDays: 0,
    note: "",
  });
  const [loading, setLoading] = useState(false);

  const fetchItems = async () => {
    try {
      setLoading(true);
      const { data, error } = await fetchAllRows((from, to) => supabase
        .from("customer_master")
        .select(CUSTOMER_SELECT_COLUMNS)
        .order("customer_name", { ascending: true }).order("id").range(from, to));
      if (error) throw error;
      const mappedItems = (data || []).map((row) => ({
          id: row.id,
          customerName: row.customer_name || "",
          customerNameKana: row.customer_name_kana || "",
          shippingOffsetDays: row.shipping_offset_days || 0,
          note: row.note || "",
        })).sort(compareCustomerNames);
      setItems(mappedItems);
      setOriginals(new Map(mappedItems.map(item => [item.id, item])));
    } catch (error) {
      console.error(error);
      alert("得意先マスタの取得に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const loadItems = async () => {
      try {
        setLoading(true);

        const { data, error } = await fetchAllRows((from, to) => supabase
          .from("customer_master")
          .select(CUSTOMER_SELECT_COLUMNS)
          .order("customer_name", {
            ascending: true,
          }).order("id").range(from, to));

        if (error) {
          throw error;
        }

        const mappedItems: CustomerMaster[] = (data || []).map((row) => ({
          id: row.id,
          customerName: row.customer_name || "",
          customerNameKana: row.customer_name_kana || "",
          shippingOffsetDays: row.shipping_offset_days || 0,
          note: row.note || "",
        }));

        setOriginals(new Map(mappedItems.map(item => [item.id, item])));
        setItems(mappedItems.sort(compareCustomerNames));
      } catch (error) {
        console.error(error);
        alert("得意先マスタの取得に失敗しました");
      } finally {
        setLoading(false);
      }
    };

    void loadItems();
  }, []);

  const handleAdd = async () => {
    const message=validateCustomerReading(form.customerName,form.customerNameKana);
    if (message) {
      alert(message);
      return;
    }

    const { error } = await supabase.from("customer_master").insert({
      customer_name: form.customerName,
      customer_name_kana: form.customerNameKana.trim(),
      shipping_offset_days: Number(form.shippingOffsetDays),
      note: form.note,
    });
    if (error) {
      alert("登録に失敗しました");
      return;
    }
    setForm({ customerName: "", customerNameKana: "", shippingOffsetDays: 0, note: "" });
    await fetchItems();
  };

  const handleSave = async (item: CustomerMaster) => {
    const original = originals.get(item.id);
    if (!original) return;
    const readingChanged = original.customerNameKana !== item.customerNameKana;
    const message = original.customerName !== item.customerName || readingChanged
      ? validateCustomerReading(item.customerName, item.customerNameKana || "") : "";
    if(message) {alert(message);return;}
    const { error } = await supabase
      .from("customer_master")
      .update({
        customer_name: item.customerName,
        ...(readingChanged && { customer_name_kana: (item.customerNameKana || "").trim() }),
        shipping_offset_days: Number(item.shippingOffsetDays),
        note: item.note,
      })
      .eq("id", item.id);
    if (error) alert("保存に失敗しました");
    await fetchItems();
  };

  const handleDelete = async (id: string) => {
    if (!confirm("削除しますか？")) return;
    await supabase.from("customer_master").delete().eq("id", id);
    await fetchItems();
  };

  const updateItem = (
    id: string,
    field: keyof CustomerMaster,
    value: string | number,
  ) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)),
    );
  };

  return (
    <div className={styles.container}>
      <div className={styles.headerArea}>
        <Link href="/masterSettings" className={styles.backButton}>
          ← マスタ設定に戻る
        </Link>
        <h1 className={styles.title}>得意先マスタ</h1>
      </div>
      <MasterImport kind="customer" onRegistered={fetchItems} />

      <div className={styles.formCard}>
        <div className={styles.formGrid}>
          <label className={styles.fieldLabel}>
            <span className={styles.fieldLabelText}>得意先名</span>
          <input
            className={styles.input}
            placeholder="得意先名"
            value={form.customerName}
            onChange={(e) => setForm({ ...form, customerName: e.target.value })}
          />
          </label>
          <label className={styles.fieldLabel}>
            <span className={styles.fieldLabelText}>ふりがな</span>
            <input className={styles.input} placeholder="例：かわねさんぷるこうぎょう"
              value={form.customerNameKana} maxLength={256}
              onChange={e=>setForm({...form,customerNameKana:e.target.value})}/>
          </label>
          <label className={styles.fieldLabel}>
            <span className={styles.fieldLabelText}>出荷日ルール</span>
          <select
            className={styles.select}
            value={form.shippingOffsetDays}
            onChange={(e) =>
              setForm({ ...form, shippingOffsetDays: Number(e.target.value) })
            }
          >
            {shippingOffsetOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          </label>
          <label className={styles.fieldLabel}>
            <span className={styles.fieldLabelText}>備考</span>
          <input
            className={styles.input}
            placeholder="備考"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
          </label>
        </div>
        <div className={styles.buttonRow}>
          <button className={styles.addButton} onClick={handleAdd}>
            追加
          </button>
        </div>
      </div>

      {loading && <div className={styles.loading}>読み込み中...</div>}
      <p>日本語名を先にふりがなの五十音順、英字名を後にA→Zで表示します。漢字名のふりがな未登録データは末尾に表示します。</p>
      <div className={styles.tableCard}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>得意先名</th>
              <th>ふりがな</th>
              <th>出荷日ルール</th>
              <th>備考</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>
                  <input
                    className={styles.tableInput}
                    value={item.customerName}
                    onChange={(e) =>
                      updateItem(item.id, "customerName", e.target.value)
                    }
                  />
                </td>
                <td>
                  <input className={styles.tableInput} aria-label={`${item.customerName}のふりがな`}
                    placeholder="ふりがな" maxLength={256} value={item.customerNameKana||""}
                    onChange={e=>updateItem(item.id,"customerNameKana",e.target.value)}/>
                </td>
                <td>
                  <select
                    className={styles.select}
                    value={item.shippingOffsetDays}
                    onChange={(e) =>
                      updateItem(
                        item.id,
                        "shippingOffsetDays",
                        Number(e.target.value),
                      )
                    }
                  >
                    {shippingOffsetOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    className={styles.tableInput}
                    value={item.note}
                    onChange={(e) =>
                      updateItem(item.id, "note", e.target.value)
                    }
                  />
                </td>
                <td className={styles.actionArea}>
                  <button
                    className={styles.saveButton}
                    onClick={() => handleSave(item)}
                  >
                    保存
                  </button>
                  <button
                    className={styles.deleteButton}
                    onClick={() => handleDelete(item.id)}
                  >
                    削除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
