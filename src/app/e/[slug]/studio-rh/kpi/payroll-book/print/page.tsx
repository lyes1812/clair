import "@/styles/payroll-book.css";
import { notFound } from "next/navigation";
import { requireWorkspace } from "@/lib/workspace";
import { loadPayrollBook } from "../../payroll-book-data";
import { PayrollBookView } from "../../PayrollBookView";

export const dynamic = "force-dynamic";
export default async function PayrollBookPrintPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const search = await searchParams;
  const { workspace } = await requireWorkspace(slug);
  if ((Array.isArray(search.detail) ? search.detail[0] : search.detail) === "1" && workspace.role === "reader") notFound();
  const data = await loadPayrollBook(slug, search);
  return <PayrollBookView slug={slug} {...data} printMode />;
}
