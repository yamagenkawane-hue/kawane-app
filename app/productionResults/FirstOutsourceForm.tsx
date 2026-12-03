"use client";

import { useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { OrderProcess } from "@/app/type";
import OutsourceTransferDialog from "@/app/components/OutsourceTransferDialog/OutsourceTransferDialog";
import supabase from "@/lib/supabase";

export default function FirstOutsourceForm({ process, manufacturingNext }: { process: OrderProcess; manufacturingNext: boolean }) {
  const router = useRouter();
  const editReturnQuantity = useSearchParams()?.get("edit") === "returnQuantity";
  const request = useRef({ fingerprint: "", key: "" });
  const close = () => router.push("/reservation");

  return (
    <OutsourceTransferDialog
      editReturnQuantity={editReturnQuantity}
      manufacturingNext={manufacturingNext}
      today={new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" })}
      request={{
        firstOrderNo: process.orderNo,
        processName: process.processName,
        orderProcessId: process.id,
        quantity: Math.max(0, process.plannedAmount - process.completedAmount),
        dates: {
          sentDate: process.outsourceSentDate || "",
          expectedDate: process.outsourceExpectedReturnDate || "",
          returnedDate: "",
        },
        lotId: "",
        lotNo: "",
        idempotencyKey: "",
      }}
      onCancel={close}
      onSubmit={async (quantity, dates, _scheduleId, returnedLotNo) => {
        const payload = {
          p_process: process.id,
          p_sent: dates.sentDate,
          p_expected: dates.expectedDate || null,
          p_returned: dates.returnedDate || null,
          p_lot: dates.returnedDate ? returnedLotNo : null,
          p_quantity: dates.returnedDate ? quantity : null,
        };
        const fingerprint = JSON.stringify(payload);
        if (request.current.fingerprint !== fingerprint) {
          request.current = { fingerprint, key: crypto.randomUUID() };
        }
        const { error } = manufacturingNext && dates.returnedDate
          ? await supabase.rpc("receive_for_manufacturing", {
              p_process: process.id, p_sent: dates.sentDate, p_expected: dates.expectedDate || null,
              p_returned: dates.returnedDate, p_quantity: quantity, p_key: request.current.key,
            })
          : await supabase.rpc("register_first_outsource", {
          ...payload,
          p_key: request.current.key,
        });
        if (error) throw new Error(error.message);
        close();
      }}
    />
  );
}
