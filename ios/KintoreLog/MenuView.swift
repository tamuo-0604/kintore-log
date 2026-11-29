import SwiftUI
import UniformTypeIdentifiers

/// メニュータブ：メニューの追加・編集と、設定・バックアップ
struct MenuView: View {
    @EnvironmentObject var store: Store
    @State private var editing: Exercise?
    @State private var exporting = false
    @State private var importing = false
    @State private var notice: String?
    @ObservedObject private var health = HealthSync.shared

    var body: some View {
        NavigationStack {
            List {
                ForEach(bodyParts) { p in
                    let list = store.data.exercises.filter { $0.part == p.id }
                    if !list.isEmpty {
                        Section {
                            ForEach(list) { ex in
                                Button { editing = ex } label: {
                                    HStack {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(ex.name).foregroundStyle(Color.primary)
                                            Text(subtitle(ex)).font(.caption).foregroundStyle(.secondary)
                                        }
                                        Spacer()
                                        if ex.archived {
                                            Text("非表示").font(.caption).foregroundStyle(.secondary)
                                        }
                                    }
                                }
                            }
                        } header: {
                            PartLabel(part: p.id)
                        }
                    }
                }

                Section {
                    if health.available {
                        Toggle("ヘルスケアと連携", isOn: Binding(
                            get: { health.enabled },
                            set: { $0 ? health.turnOn() : health.turnOff() }
                        ))
                        if health.enabled {
                            Button(health.busy ? "読み込み中…" : "今すぐ読み込む") { health.importNow() }
                                .disabled(health.busy)
                        }
                    } else {
                        Text("この端末ではヘルスケアを使えません").foregroundStyle(.secondary)
                    }
                    if !health.status.isEmpty {
                        Text(health.status).font(.footnote).foregroundStyle(.secondary)
                    }
                } header: {
                    Text("ヘルスケア")
                } footer: {
                    Text("体重・体脂肪率・ウエスト・身長をヘルスケアから読み込み、このアプリで記録した値はヘルスケアにも保存します。HIIT と有酸素はワークアウトとして保存します。読み込めないときは、iPhone の「設定」→「ヘルスケア」→「データアクセスとデバイス」→「筋トレログ」で許可を確認してください。")
                }

                Section {
                    Toggle("記録したら自動でスタート", isOn: $store.data.settings.restAuto)
                        .onChange(of: store.data.settings.restAuto) { store.touchSettings() }
                    Picker("標準の休憩時間", selection: $store.data.settings.restSec) {
                        Text("60秒").tag(60.0)
                        Text("90秒").tag(90.0)
                        Text("2分").tag(120.0)
                        Text("3分").tag(180.0)
                    }
                    .onChange(of: store.data.settings.restSec) { store.touchSettings() }
                } header: {
                    Text("休憩タイマー")
                } footer: {
                    Text("メニューごとに休憩時間を決めていないときは、この時間を使います。休憩が終わると通知でお知らせします（画面を消していても届きます）。")
                }

                Section {
                    Button("バックアップを書き出す") { exporting = true }
                    Button("バックアップから復元") { importing = true }
                } header: {
                    Text("データ")
                } footer: {
                    Text("ネイティブ版は端末間の自動同期にまだ対応していません。Web 版（PWA）のバックアップはそのまま読み込めます。")
                }
            }
            .navigationTitle("メニュー")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        editing = Exercise(id: Store.newID(), name: "", part: "chest", kind: "weight",
                                           step: 2.5, defWeight: 20, defReps: 10, archived: false)
                    } label: {
                        Label("追加", systemImage: "plus")
                    }
                }
            }
            .sheet(item: $editing) { ex in
                ExerciseEditor(draft: ex, isNew: store.exercise(ex.id) == nil)
            }
            .fileExporter(isPresented: $exporting, document: BackupDocument(data: store.exportData()),
                          contentType: .json, defaultFilename: "kintore-log-\(Day.today)") { _ in }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { result in
                guard case .success(let url) = result else { return }
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                if let raw = try? Data(contentsOf: url), store.importData(raw) {
                    notice = "復元しました"
                } else {
                    notice = "このファイルは読み込めませんでした"
                }
            }
            .alert(notice ?? "", isPresented: Binding(get: { notice != nil }, set: { if !$0 { notice = nil } })) {
                Button("OK", role: .cancel) {}
            }
        }
    }

    private func subtitle(_ ex: Exercise) -> String {
        var items: [String] = []
        if ex.allParts.count > 1 { items.append(ex.allParts.map { bodyPart($0).name }.joined(separator: "・")) }
        items.append(kindNames.first(where: { $0.id == ex.kind })?.name ?? "")
        if ex.kind != "hiit" && ex.kind != "cardio" { items.append("休憩 " + restText(store.restSeconds(ex))) }
        return items.joined(separator: "・")
    }
}


struct ExerciseEditor: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State var draft: Exercise
    let isNew: Bool
    @State private var confirmingDelete = false

    var body: some View {
        NavigationStack {
            Form {
                Section("メニュー名") {
                    TextField("例: インクラインベンチプレス", text: $draft.name)
                }
                Section {
                    Picker("記録のしかた", selection: $draft.kind) {
                        ForEach(kindNames) { k in Text(k.name).tag(k.id) }
                    }
                }
                Section {
                    ForEach(bodyParts) { p in
                        Button { toggle(p.id) } label: {
                            HStack {
                                Circle().fill(p.color).frame(width: 10, height: 10)
                                Text(p.name).foregroundStyle(Color.primary)
                                if draft.allParts.first == p.id && draft.allParts.count > 1 {
                                    Text("メイン").font(.caption2.bold()).foregroundStyle(.secondary)
                                }
                                Spacer()
                                if draft.allParts.contains(p.id) {
                                    Image(systemName: "checkmark").foregroundStyle(Color.accentColor)
                                }
                            }
                        }
                    }
                } header: {
                    Text("カテゴリ（複数選べます）")
                } footer: {
                    Text("最初に選んだものがメインになり、色や一覧の並びに使います。")
                }
                if draft.kind == "weight" || draft.kind == "body" || draft.kind == "time" {
                    Section {
                        Picker("セット間の休憩", selection: Binding(get: { draft.restSec ?? 0 }, set: { draft.restSec = $0 })) {
                            Text("標準（\(restText(store.data.settings.restSec))）").tag(0.0)
                            ForEach([60.0, 90, 120, 180, 240, 300], id: \.self) { Text(restText($0)).tag($0) }
                        }
                    } footer: {
                        Text("記録したあとに始まる休憩タイマーの時間です。")
                    }
                }
                Section("最初の値") {
                    if draft.kind == "hiit" {
                        numberRow("本数", $draft.defReps)
                        numberRow("高強度 (秒)", $draft.defWeight)
                        numberRow("インターバル (秒)", Binding(get: { draft.rest ?? 10 }, set: { draft.rest = $0 }))
                        numberRow("開始前の準備 (秒)", Binding(get: { draft.prep ?? 10 }, set: { draft.prep = $0 }))
                    } else if draft.kind == "cardio" {
                        numberRow("距離 (km)", $draft.defWeight)
                        numberRow("時間 (分)", Binding(get: { (draft.defReps / 6).rounded() / 10 }, set: { draft.defReps = ($0 * 60).rounded() }))
                    } else {
                        if draft.kind == "weight" {
                            numberRow("重量 (kg)", $draft.defWeight)
                            Picker("＋−の刻み (kg)", selection: $draft.step) {
                                ForEach([0.5, 1, 2, 2.5, 5, 10], id: \.self) { v in Text(formatNumber(v)).tag(v) }
                            }
                        }
                        numberRow(draft.kind == "time" ? "目標の秒数" : "目標の回数", $draft.defReps)
                    }
                }
                if !isNew {
                    Section {
                        Toggle("記録画面に表示", isOn: Binding(get: { !draft.archived }, set: { draft.archived = !$0 }))
                        Button("このメニューを削除", role: .destructive) { confirmingDelete = true }
                    } footer: {
                        Text("削除すると、このメニューの記録も一緒に消えます。隠すだけなら「記録画面に表示」をオフに。")
                    }
                }
            }
            .navigationTitle(isNew ? "メニューを追加" : "メニューを編集")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("キャンセル") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        draft.name = draft.name.trimmingCharacters(in: .whitespaces)
                        store.saveExercise(draft)
                        dismiss()
                    }
                    .disabled(draft.name.trimmingCharacters(in: .whitespaces).isEmpty || draft.defReps <= 0)
                }
            }
            .confirmationDialog("「\(draft.name)」を削除しますか？", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("削除する", role: .destructive) {
                    store.deleteExercise(draft.id)
                    dismiss()
                }
            }
        }
    }

    /// カテゴリのオン・オフ。最後の 1 つは外せない
    private func toggle(_ id: String) {
        var list = draft.allParts
        if let i = list.firstIndex(of: id) {
            guard list.count > 1 else { return }
            list.remove(at: i)
        } else {
            list.append(id)
        }
        draft.parts = list
        draft.part = list[0]
    }

    private func numberRow(_ label: String, _ value: Binding<Double>) -> some View {
        LabeledContent(label) {
            TextField("0", value: value, format: .number)
                .keyboardType(.decimalPad).multilineTextAlignment(.trailing)
        }
    }
}


struct BackupDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.json] }
    var data: Data

    init(data: Data) { self.data = data }

    init(configuration: ReadConfiguration) throws {
        data = configuration.file.regularFileContents ?? Data()
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}
