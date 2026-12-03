"use client";

import Link from "next/link";
import { CalendarDays, Factory, Package, Settings2, Users } from "lucide-react";
import styles from "../settings/page.module.css";

const masterMenus = [
  {
    title: "製品マスタ",
    text: "製品コード・製品名・規格などを管理",
    href: "/productMaster",
    icon: <Package size={34} />,
  },
  {
    title: "製品工程マスタ",
    text: "製品ごとの工程順と外注先を管理",
    href: "/productProcesses",
    icon: <Settings2 size={34} />,
  },
  {
    title: "受注別工程管理（個別設定）",
    text: "対象の注番を選び、未着手の工程を変更",
    href: "/orderProcesses",
    icon: <Settings2 size={34} />,
  },
  {
    title: "工程マスタ",
    text: "工程順・使用可否・外注工程区分を管理",
    href: "/processMaster",
    icon: <Settings2 size={34} />,
  },
  {
    title: "材料マスタ",
    text: "製造で使用する材料情報を管理",
    href: "/materialMaster",
    icon: <Settings2 size={34} />,
  },
  {
    title: "外注先マスタ",
    text: "外注工程で使用する取引先を管理",
    href: "/subcontractors",
    icon: <Factory size={34} />,
  },
  {
    title: "得意先マスタ",
    text: "得意先別の出荷日自動設定ルールを管理",
    href: "/customerMaster",
    icon: <Users size={34} />,
  },
  {
    title: "休日マスタ",
    text: "休日・会社休業日・特別休業日を設定",
    href: "/calendar",
    icon: <CalendarDays size={34} />,
  },
  {
    title: "履歴管理マスタ",
    text: "保存期間・退避・詳細履歴の削除と復元を管理",
    href: "/historyRetention",
    icon: <Settings2 size={34} />,
  },
];

export default function MasterSettingsPage() {
  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <Link href="/settings" className={styles.backButton}>
          ← システム設定へ戻る
        </Link>
        <div>
          <p className={styles.subTitle}>Yamagen System</p>
          <h1 className={styles.title}>マスタ設定</h1>
        </div>
      </div>

      <div className={styles.grid}>
        {masterMenus.map((menu) => (
          <Link key={menu.href} href={menu.href} className={styles.card}>
            <div className={styles.iconArea}>{menu.icon}</div>

            <div className={styles.cardBody}>
              <h2 className={styles.cardTitle}>{menu.title}</h2>
              <p className={styles.cardText}>{menu.text}</p>
            </div>

            <div className={styles.arrow}>→</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
