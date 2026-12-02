"use client";

import { useEffect, useState } from "react";

import type { BankTransferInstructionDTO } from "@/contracts";
import { renderVietQrSvg } from "@/lib/payment/vietqr";
import { formatVnd } from "@/lib/storefront/product-presentation";

export function VietQrCodeBox({ bankTransfer }: { bankTransfer: BankTransferInstructionDTO }) {
  const [svgMarkup, setSvgMarkup] = useState<string>("");

  useEffect(() => {
    let active = true;
    void renderVietQrSvg(bankTransfer.vietQrPayload)
      .then((svg) => {
        if (active) setSvgMarkup(svg);
      })
      .catch(() => {
        if (active) setSvgMarkup("");
      });
    return () => {
      active = false;
    };
  }, [bankTransfer.vietQrPayload]);

  const copyText = (value: string) => {
    void navigator.clipboard?.writeText(value);
  };

  return (
    <section
      data-bank-transfer-instructions
      className="border border-border bg-cream px-5 py-6 text-left sm:px-6"
    >
      <p className="text-xs font-bold tracking-[0.18em] text-foreground uppercase">
        THÔNG TIN CHUYỂN KHOẢN CÔNG TY (VIETQR)
      </p>
      <div className="mt-5 grid gap-6 sm:grid-cols-[220px_1fr] sm:items-start">
        <div
          data-vietqr-svg-container
          className="flex min-h-[220px] items-center justify-center border border-border bg-background p-2"
        >
          {svgMarkup ? (
            <div
              aria-label={`Mã VietQR thanh toán đơn ${bankTransfer.transferReference}`}
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          ) : (
            <span className="text-xs text-foreground-muted">Đang tạo mã QR...</span>
          )}
        </div>

        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
              NGÂN HÀNG
            </dt>
            <dd className="mt-1 font-semibold text-foreground">{bankTransfer.bankName}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
              CHỦ TÀI KHOẢN
            </dt>
            <dd className="mt-1 font-semibold text-foreground">{bankTransfer.accountHolder}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
              SỐ TÀI KHOẢN
            </dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2 font-mono font-semibold text-foreground">
              <span>{bankTransfer.accountNumber}</span>
              <button
                type="button"
                onClick={() => copyText(bankTransfer.accountNumber)}
                className="border border-border px-2 py-0.5 text-[10px] font-bold uppercase hover:border-foreground"
              >
                Sao chép
              </button>
            </dd>
          </div>
          <div>
            <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
              SỐ TIỀN CHÍNH XÁC
            </dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2 font-semibold text-accent">
              <span>{formatVnd(bankTransfer.amountVnd)}</span>
              <button
                type="button"
                onClick={() => copyText(String(bankTransfer.amountVnd))}
                className="border border-border px-2 py-0.5 text-[10px] font-bold text-foreground uppercase hover:border-foreground"
              >
                Sao chép
              </button>
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
              NỘI DUNG CHUYỂN KHOẢN
            </dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2 font-mono font-semibold text-foreground">
              <span>{bankTransfer.transferReference}</span>
              <button
                type="button"
                onClick={() => copyText(bankTransfer.transferReference)}
                className="border border-border px-2 py-0.5 text-[10px] font-bold uppercase hover:border-foreground"
              >
                Sao chép
              </button>
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-[10px] font-bold tracking-[0.14em] text-foreground-muted uppercase">
              MÃ DỮ LIỆU VIETQR (EMVCo)
            </dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2 break-all font-mono text-xs text-foreground-muted">
              <span>{bankTransfer.vietQrPayload}</span>
              <button
                type="button"
                onClick={() => copyText(bankTransfer.vietQrPayload)}
                className="shrink-0 border border-border px-2 py-0.5 text-[10px] font-bold text-foreground uppercase hover:border-foreground"
              >
                Sao chép QR
              </button>
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

