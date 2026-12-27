import { useState } from "react";
import { useNavigate } from "react-router-dom";
import Icon from "../components/Icon";
import { Button, CodeBlock, Modal, Notice, Segmented } from "../components/ui";
import { Field, Select } from "../components/inputs";
import { TYPE_LABEL } from "../components/DataTable";
import { DatabaseForm } from "./SourcePage";
import { callApi, useFlow, usePipeline, useStore } from "../lib/store";
import { downloadText } from "../lib/util";
import WorkflowHeader from "../components/WorkflowHeader";
import FlowControls from "../components/FlowControls";
const SQL_TYPE = {
  postgresql: {
    int: "BIGINT",
    float: "DOUBLE PRECISION",
    string: "TEXT",
    bool: "BOOLEAN",
    datetime: "TIMESTAMP",
    date: "DATE",
  },
  mysql: {
    int: "BIGINT",
    float: "DOUBLE",
    string: "TEXT",
    bool: "TINYINT(1)",
    datetime: "DATETIME",
    date: "DATE",
  },
  sqlserver: {
    int: "BIGINT",
    float: "FLOAT",
    string: "NVARCHAR(MAX)",
    bool: "BIT",
    datetime: "DATETIME2",
    date: "DATE",
  },
};

export default function OutputPage() {
  const { state } = useStore();
  const [flow, update] = useFlow();
  const navigate = useNavigate();
  const { source, run } = usePipeline(flow);
  const [pushing, setPushing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const out = flow.output;
  const result = run?.output || null;
  const cleanError = run?.error || null;
  const kind = out.kind;

  const ext = out.file.format;
  // Backend ghi tệp (POST /api/export) và đặt tên tệp; trình duyệt chỉ lưu tệp nhận về
  const download = async () => {
    setSaveError(null);
    setSaving(true);
    try {
      const res = await callApi("/api/export", {
        json: { table: result, format: ext, name: out.file.name || flow.name },
      });
      const cd = res.headers.get("Content-Disposition") || "";
      const name = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/)?.[1] || `du_lieu_sach.${ext}`);
      const blob = await res.blob();
      downloadText(name, blob, blob.type);
    } catch (e) {
      setSaveError(e.message);
    }
    setSaving(false);
  };

  return (
    <div className="page">
      <WorkflowHeader active={3} title="Xuất dữ liệu" description="Chọn định dạng tệp hoặc cấu hình đích để đưa dữ liệu đã làm sạch đi tiếp." actions={<FlowControls />} />
      <div className="output-layout">
        <section className="card">
          {kind === "file" && (
            <>
              <div className="card-head">
                <h2>Tệp kết quả</h2>
              </div>
              <div className="card-body">
                <div className="export-row">
                  <Field label="Định dạng">
                    <Select
                      options={[
                        ["xlsx", "Excel (.xlsx)"],
                        ["csv", "CSV"],
                        ["json", "JSON"],
                        ["jsonl", "JSON Lines"],
                      ]}
                      value={out.file.format}
                      onChange={(v) => {
                        setSaveError(null);
                        update((f) => {
                          f.output.file.format = v;
                        });
                      }}
                    />
                  </Field>
                  <Field label="Tên tệp">
                    <div className="input-affix">
                      <input
                        className="input"
                        value={out.file.name}
                        placeholder={flow.name || "du_lieu_sach"}
                        onChange={(e) =>
                          update((f) => {
                            f.output.file.name = e.target.value;
                          })
                        }
                      />
                      <span className="affix">.{ext}</span>
                    </div>
                  </Field>
                  <Button
                    variant="primary"
                    icon="download"
                    disabled={!result || saving}
                    onClick={download}
                  >
                    {saving ? "Đang tạo tệp…" : "Tải xuống"}
                  </Button>
                </div>
                {saveError && <Notice tone="error" title={saveError} />}
                {!result && source.status === "remote" && (
                  <Notice
                    tone="warning"
                    title="Chưa kết nối được cơ sở dữ liệu nên chưa có dữ liệu để tải về"
                  />
                )}
              </div>
            </>
          )}
          {kind === "database" && (
            <>
              <div className="card-head">
                <h2>Cơ sở dữ liệu đích</h2>
              </div>
              <div className="card-body">
                <DatabaseForm
                  value={out.db}
                  onChange={(v) =>
                    update((f) => {
                      f.output.db = v;
                    })
                  }
                >
                  <Field label="Bảng đích">
                    <input
                      className="input"
                      value={out.db.table}
                      placeholder="public.don_hang_sach"
                      onChange={(e) =>
                        update((f) => {
                          f.output.db.table = e.target.value;
                        })
                      }
                    />
                  </Field>
                  <Field label="Cách ghi">
                    <Select
                      value={out.db.mode}
                      onChange={(v) =>
                        update((f) => {
                          f.output.db.mode = v;
                        })
                      }
                      options={[
                        ["append", "Thêm vào bảng"],
                        ["replace", "Ghi đè toàn bộ bảng"],
                        ["create", "Tạo bảng mới"],
                      ]}
                    />
                  </Field>
                </DatabaseForm>
                {result && (
                  <div className="schema-map">
                    <div className="sub-title">Cột sẽ ghi vào bảng</div>
                    <table className="simple-table">
                      <thead>
                        <tr>
                          <th>Cột</th>
                          <th>Kiểu dữ liệu</th>
                          <th>
                            Kiểu trong{" "}
                            {out.db.engine === "mysql"
                              ? "MySQL"
                              : out.db.engine === "sqlserver"
                                ? "SQL Server"
                                : "PostgreSQL"}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.columns.map((c) => (
                          <tr key={c.name}>
                            <td>{c.name}</td>
                            <td>{TYPE_LABEL[c.type]}</td>
                            <td className="mono">
                              {SQL_TYPE[out.db.engine][c.type]}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="actions-row">
                  <Button
                    variant="primary"
                    icon="upload"
                    disabled={!out.db.host || !out.db.database || !out.db.table}
                    onClick={() => setPushing(true)}
                  >
                    Đẩy dữ liệu
                  </Button>
                </div>
              </div>
            </>
          )}
        </section>

        {cleanError && <Notice tone="error" title="Chưa làm sạch được dữ liệu">{cleanError}</Notice>}
      </div>

      <div className="page-foot">
        <Button onClick={() => navigate("/lam-sach")}>
          <Icon name="chevronLeft" size={15} /> Làm sạch
        </Button>
        <span />
      </div>

      {pushing && (
        <PushModal
          flow={flow}
          datasets={state.datasets}
          steps={run?.steps}
          rows={result?.rows.length}
          onClose={() => setPushing(false)}
        />
      )}
    </div>
  );
}

function destLabel(flow) {
  const o = flow.output;
  if (o.kind === "file")
    return `Tệp ${o.file.name || flow.name || "du_lieu_sach"}.${o.file.format}`;
  return `Bảng ${o.db.table || "…"} (${o.db.database || "CSDL"})`;
}

/** Cấu hình công việc (không chứa mật khẩu) để máy chủ xử lý thực thi. */
export function jobSpec(flow, datasets, steps) {
  const strip = (o) => {
    const { password, ...rest } = o;
    return rest;
  };
  const extractorFor = (dataset) => {
    const ext = (dataset?.name?.split(".").pop() || "csv").toLowerCase();
    const path = dataset?.name || "";
    if (["xlsx", "xlsm"].includes(ext)) return { type: "excel", params: { path, sheet: dataset?.options?.sheet || undefined } };
    if (["json", "jsonl", "ndjson"].includes(ext)) {
      return { type: "json", params: { path, lines: ext !== "json", record_path: dataset?.options?.recordPath || undefined } };
    }
    return { type: "csv", params: { path, sep: ext === "tsv" ? "\t" : undefined } };
  };
  const configuredSteps = (steps || []).map((step) => {
    if (step.type !== "join" || !step.params?.right_dataset_id) return step;
    const { right_dataset_id, ...params } = step.params;
    const dataset = datasets.find((item) => item.id === right_dataset_id);
    return { ...step, params: { ...params, right: extractorFor(dataset) } };
  });
  const s = flow.source;
  return {
    name: flow.name,
    source:
      s.kind === "file"
        ? {
            type: "file",
            file: datasets.find((d) => d.id === s.datasetId)?.name || null,
            options: datasets.find((d) => d.id === s.datasetId)?.options,
          }
        : { type: "database", ...strip(s.db) },
    transform: { mode: "auto", prepare: null, steps: configuredSteps },
    destination:
      flow.output.kind === "file"
        ? { type: "file", ...flow.output.file }
        : { type: "database", ...strip(flow.output.db) },
  };
}

function PushModal({ flow, datasets, steps, rows, onClose }) {
  const [view, setView] = useState("summary");
  const spec = JSON.stringify(jobSpec(flow, datasets, steps), null, 2);
  return (
    <Modal
      title="Đẩy dữ liệu"
      onClose={onClose}
      width={640}
      footer={
        <>
          <Button
            icon="download"
            onClick={() =>
              downloadText(
                "luong.job.json",
                spec + "\n",
                "application/json",
              )
            }
          >
            Tải cấu hình
          </Button>
          <Button variant="primary" onClick={onClose}>
            Đóng
          </Button>
        </>
      }
    >
      <Notice tone="warning" title="Chưa kết nối máy chủ xử lý">
        Giao diện chưa được nối với hệ thống xử lý nên chưa thể ghi dữ liệu vào
        đích. Cấu hình bên dưới là công việc sẽ được gửi đi khi kết nối.
      </Notice>
      <Segmented
        value={view}
        onChange={setView}
        options={[
          { value: "summary", label: "Tóm tắt" },
          { value: "json", label: "Cấu hình" },
        ]}
      />
      <div className="push-body">
        {view === "summary" ? (
          <dl className="kv">
            <dt>Luồng</dt>
            <dd>{flow.name}</dd>
            <dt>Làm sạch</dt>
            <dd>
              Tự động{steps ? ` · ${steps.length} thao tác` : " khi chạy"}
            </dd>
            <dt>Số dòng</dt>
            <dd>
              {rows != null
                ? rows.toLocaleString("vi-VN")
                : "xác định khi chạy"}
            </dd>
            <dt>Đích</dt>
            <dd>{destLabel(flow)}</dd>
          </dl>
        ) : (
          <CodeBlock label="job.json" code={spec} maxHeight="320px" />
        )}
      </div>
    </Modal>
  );
}
