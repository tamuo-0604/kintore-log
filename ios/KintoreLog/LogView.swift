import SwiftUI

/// 記録タブ：メニューを選ぶ → 回数を入れて記録
struct LogView: View {
    @EnvironmentObject var store: Store
    @State private var date = Day.today
    @State private var partFilter = "all"
    @State private var selected: Exercise?

    private var daySets: [WorkoutSet] { store.sets(on: date) }

    private var exercises: [Exercise] {
        store.data.exercises.filter { !$0.archived && (partFilter == "all" || $0.allParts.contains(partFilter)) }
    }

    private var usedParts: [BodyPart] {
        bodyParts.filter { p in store.data.exercises.contains { !$0.archived && $0.allParts.contains(p.id) } }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 10) {
                        Tile(label: "種目", value: "\(Set(daySets.map { $0.exId }).count)")
                        Tile(label: "セット", value: "\(daySets.count)")
                        Tile(label: "ボリューム", value: formatNumber(daySets.reduce(0) { $0 + store.volume($1) }), unit: "kg")
                    }

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            filterChip("all", "すべて", nil)
                            ForEach(usedParts) { p in filterChip(p.id, p.name, p.color) }
                        }
                    }

                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 158), spacing: 10)], spacing: 10) {
                        ForEach(exercises) { ex in
                            Button { selected = ex } label: { card(ex) }
                                .buttonStyle(.plain)
                        }
                    }
                }
                .padding(16)
                .padding(.bottom, 80)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle(date == Day.today ? "今日" : Day.label(date))
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    DatePicker("記録する日", selection: Binding(
                        get: { Day.date(date) },
                        set: { date = Day.string($0) }
                    ), in: ...Date(), displayedComponents: .date)
                    .labelsHidden()
                }
            }
            .sheet(item: $selected) { ex in
                SetInputView(exerciseID: ex.id, date: date)
                    .presentationDetents([.large])
                    .presentationDragIndicator(.visible)
            }
        }
    }

    private func filterChip(_ id: String, _ name: String, _ color: Color?) -> some View {
        let on = partFilter == id
        return Button { partFilter = id } label: {
            HStack(spacing: 6) {
                if let color { Circle().fill(color).frame(width: 8, height: 8) }
                Text(name).font(.subheadline.weight(.semibold))
            }
            .padding(.horizontal, 14)
            .frame(height: 38)
            .foregroundStyle(on ? Color(.systemBackground) : Color.primary)
            .background(on ? Color.primary : Color(.secondarySystemGroupedBackground), in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private func card(_ ex: Exercise) -> some View {
        let count = daySets.filter { $0.exId == ex.id }.count
        let last = store.lastSession(ex.id, before: date)
        return VStack(alignment: .leading, spacing: 4) {
            HStack {
                PartsLabel(parts: ex.allParts)
                Spacer()
                if count > 0 {
                    Text("\(count)セット")
                        .font(.caption2.weight(.heavy))
                        .padding(.horizontal, 8).padding(.vertical, 2)
                        .background(Color.accentColor, in: Capsule())
                        .foregroundStyle(Color(.systemBackground))
                }
            }
            Text(ex.name).font(.headline).multilineTextAlignment(.leading)
            Spacer(minLength: 8)
            Group {
                if let last, let first = last.sets.first {
                    Text("前回 \(Day.short(last.date))・\(store.text(ex, first))")
                } else {
                    Text("記録なし")
                }
            }
            .font(.caption).foregroundStyle(.secondary)
        }
        .padding(14)
        .frame(maxWidth: .infinity, minHeight: 108, alignment: .topLeading)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 18))
    }
}

/// 入力シート：重量と回数を＋−で決めて「記録」
struct SetInputView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let exerciseID: String
    let date: String

    @State private var weight: Double = 0
    @State private var reps: Double = 0
    @State private var loaded = false
    @State private var recordCount = 0
    @State private var message: String?
    @State private var interval: Double = 10   // HIIT のインターバル秒数
    @State private var prep: Double = 10       // HIIT の開始前の準備秒数
    @State private var showTimer = false
    @State private var editingMenu = false
    @State private var undoID: String?         // 直前に記録したセット（「元に戻す」用）

    var body: some View {
        if let ex = store.exercise(exerciseID) {
            content(ex)
        } else {
            Text("メニューが見つかりません")
                .onAppear { dismiss() } // 編集画面でメニューを削除したら閉じる
        }
    }

    private func content(_ ex: Exercise) -> some View {
        let todays = store.sets(of: ex.id).filter { $0.date == date }
        let last = store.lastSession(ex.id, before: date)
        return ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 4) {
                        PartsLabel(parts: ex.allParts)
                        Text(ex.name).font(.title.weight(.heavy))
                    }
                    Spacer()
                    Button { editingMenu = true } label: {
                        Image(systemName: "pencil.circle.fill").font(.title).foregroundStyle(.tertiary)
                    }
                    .accessibilityLabel("このメニューを編集")
                    Button { dismiss() } label: {
                        Image(systemName: "xmark.circle.fill").font(.title).foregroundStyle(.tertiary)
                    }
                    .accessibilityLabel("閉じる")
                }

                VStack(alignment: .leading, spacing: 6) {
                    reference(last.map { "前回 \(Day.short($0.date))" } ?? "前回",
                              last.map { $0.sets.map { s in store.text(ex, s) }.joined(separator: " / ") } ?? "はじめての記録です")
                    if store.data.settings.restAuto && ex.kind != "hiit" && ex.kind != "cardio" {
                        // タップするとその場で変えられる。変えた時間はメニューに保存され、次回からも使われる
                        Menu {
                            Picker("休憩", selection: Binding(
                                get: { ex.restSec ?? 0 },
                                set: { value in
                                    var e = ex
                                    e.restSec = value
                                    store.saveExercise(e)
                                }
                            )) {
                                Text("標準（\(restText(store.data.settings.restSec))）").tag(0.0)
                                ForEach([60.0, 90, 120, 180, 240, 300], id: \.self) { Text(restText($0)).tag($0) }
                            }
                        } label: {
                            HStack(alignment: .firstTextBaseline, spacing: 10) {
                                Text("休憩").foregroundStyle(.secondary).frame(width: 76, alignment: .leading)
                                Text(restText(store.restSeconds(ex)) + ((ex.restSec ?? 0) > 0 ? "" : "（標準）"))
                                    .foregroundStyle(Color.primary).monospacedDigit()
                                Text("変更").foregroundStyle(Color.accentColor)
                            }
                            .font(.footnote.weight(.semibold))
                        }
                    }
                    if let best = store.best(ex) {
                        reference("自己ベスト", "\(store.scoreLabel(ex)) \(formatNumber(best))\(store.unit(ex))")
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 14))

                if ex.kind == "weight" {
                    NumberStepper(label: "重量", unit: "kg", value: $weight, step: ex.step)
                }
                if ex.kind == "hiit" {
                    NumberStepper(label: "本数（セット数）", unit: "本", value: $reps, step: 1, quick: [6, 8, 10, 12])
                    NumberStepper(label: "高強度", unit: "秒", value: $weight, step: 5, quick: [20, 30, 40, 45, 60])
                    NumberStepper(label: "インターバル（休憩）", unit: "秒", value: $interval, step: 5, quick: [10, 15, 20, 30, 60])
                    NumberStepper(label: "開始前の準備", unit: "秒", value: $prep, step: 5, quick: [0, 5, 10, 15, 30])
                } else if ex.kind == "cardio" {
                    NumberStepper(label: "距離", unit: "km", value: $weight, step: ex.step)
                    NumberStepper(label: "時間", unit: "分", value: Binding(get: { (reps / 6).rounded() / 10 }, set: { reps = $0 * 60 }),
                                  step: 1, quick: [15, 20, 30, 45, 60])
                } else if ex.kind == "time" {
                    NumberStepper(label: "時間", unit: "秒", value: $reps, step: 5, quick: [30, 45, 60, 90, 120])
                } else {
                    NumberStepper(label: "回数", unit: "回", value: $reps, step: 1, quick: [5, 8, 10, 12, 15, 20])
                }

                if ex.kind == "hiit" {
                    Button {
                        guard reps >= 1, weight >= 1 else { return }
                        showTimer = true
                    } label: {
                        Text("タイマーをスタート")
                            .font(.title3.bold())
                            .frame(maxWidth: .infinity, minHeight: 60)
                            .background(Color.accentColor, in: RoundedRectangle(cornerRadius: 18))
                            .foregroundStyle(Color(.systemBackground))
                    }
                    .buttonStyle(.plain)
                }

                // 今日の目安（1 セット目のときだけ）
                if todays.isEmpty, let sug = store.suggestion(ex, before: date) {
                    let applied = reps == sug.reps && (ex.kind != "weight" || weight == sug.weight)
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(sug.up ? "今日の目安 ↑" : "今日の目安").font(.caption.bold())
                                .foregroundStyle(sug.up ? Color.accentColor : Color.secondary)
                            Text(store.text(ex, WorkoutSet(id: "", exId: ex.id, date: date, ts: 0, weight: sug.weight, reps: sug.reps)))
                                .font(.title3.weight(.heavy).monospacedDigit())
                            Text(sug.reason).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if applied {
                            Text("入力済み").font(.caption.bold()).foregroundStyle(.secondary)
                        } else {
                            Button("この内容にする") {
                                if ex.kind == "weight" { weight = sug.weight }
                                reps = sug.reps
                            }
                            .buttonStyle(.bordered)
                        }
                    }
                    .padding(12)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(sug.up ? Color.accentColor.opacity(0.6) : Color.secondary.opacity(0.3)))
                }

                Button {
                    record(ex, weight: weight, reps: reps)
                } label: {
                    if ex.kind == "hiit" {
                        Text("タイマーを使わずに記録だけする")
                            .font(.subheadline.bold())
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 14))
                    } else {
                        Text(ex.kind == "cardio" ? "記録する" : "\(todays.count + 1)セット目を記録")
                            .font(.title3.bold())
                            .frame(maxWidth: .infinity, minHeight: 60)
                            .background(Color.accentColor, in: RoundedRectangle(cornerRadius: 18))
                            .foregroundStyle(Color(.systemBackground))
                    }
                }
                .buttonStyle(.plain)
                .sensoryFeedback(.success, trigger: recordCount)

                // 「前回と同じ」: 前回の同じ番目のセット。前回より多くやっているときは、今日の直前のセット
                if let same = sameAsBefore(ex, last: last?.sets ?? [], todays: todays) {
                    Button {
                        weight = same.0.weight
                        reps = same.0.reps
                        record(ex, weight: same.0.weight, reps: same.0.reps)
                    } label: {
                        HStack(spacing: 6) {
                            Text(same.1).foregroundStyle(.secondary)
                            Text(store.text(ex, same.0)).fontWeight(.heavy).monospacedDigit()
                            Text("で記録").foregroundStyle(.secondary)
                        }
                        .font(.subheadline)
                        .frame(maxWidth: .infinity, minHeight: 52)
                        .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 14))
                    }
                    .buttonStyle(.plain)
                }

                if message != nil || undoID != nil {
                    HStack {
                        if let message { Text(message).font(.headline) }
                        Spacer()
                        if let id = undoID {
                            Button("元に戻す") {
                                store.deleteSet(id)
                                store.restEnd = nil
                                undoID = nil
                                message = nil
                            }
                            .buttonStyle(.bordered)
                        }
                    }
                }

                if !todays.isEmpty {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(date == Day.today ? "今日のセット" : "\(Day.short(date)) のセット")
                            .font(.caption.bold()).foregroundStyle(.secondary)
                        ForEach(Array(todays.enumerated()), id: \.element.id) { index, s in
                            HStack {
                                Text("\(index + 1)").font(.caption.weight(.heavy))
                                    .frame(width: 26, height: 26)
                                    .background(Color.accentColor.opacity(0.25), in: Circle())
                                Text(store.text(ex, s)).font(.body.weight(.bold).monospacedDigit())
                                Spacer()
                                Button { store.deleteSet(s.id) } label: {
                                    Image(systemName: "xmark").foregroundStyle(.secondary)
                                }
                                .accessibilityLabel("\(index + 1)セット目を削除")
                            }
                            .padding(.vertical, 8)
                            Divider()
                        }
                    }
                }
            }
            .padding(20)
            .padding(.bottom, 80)
        }
        .sheet(isPresented: $editingMenu) {
            ExerciseEditor(draft: ex, isNew: false).environmentObject(store)
        }
        .fullScreenCover(isPresented: $showTimer) {
            HiitTimerView(name: ex.name, rounds: Int(reps), work: Int(weight), rest: Int(interval), prep: Int(prep)) { doneRounds in
                if let n = doneRounds, n > 0 {
                    store.addSet(ex, date: date, weight: weight.rounded(), reps: Double(n))
                    recordCount += 1
                }
                showTimer = false
            }
        }
        .onAppear {
            guard !loaded else { return }
            loaded = true
            // 初期値：今日の直前のセット → 前回の1セット目 → メニューの既定値
            let base = ex.kind == "hiit" ? nil : (todays.last ?? last?.sets.first)
            weight = base?.weight ?? ex.defWeight
            reps = base?.reps ?? ex.defReps
            interval = ex.rest ?? 10
            prep = ex.prep ?? 10
        }
    }

    /// 「前回と同じ」ボタンに使うセットと、その説明
    private func sameAsBefore(_ ex: Exercise, last: [WorkoutSet], todays: [WorkoutSet]) -> (WorkoutSet, String)? {
        guard ["weight", "body", "time"].contains(ex.kind) else { return nil }
        if last.count > todays.count { return (last[todays.count], "前回の\(todays.count + 1)セット目と同じ") }
        if let previous = todays.last { return (previous, "直前のセットと同じ") }
        return nil
    }

    private func record(_ ex: Exercise, weight: Double, reps: Double) {
        guard reps > 0 else { return }
        let isBest = store.addSet(ex, date: date, weight: weight, reps: reps)
        undoID = store.data.sets.last?.id
        message = isBest ? "🏆 自己ベスト更新！" : nil
        recordCount += 1
    }

    private func reference(_ key: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(key).foregroundStyle(.secondary).frame(width: 76, alignment: .leading)
            Text(value).monospacedDigit()
        }
        .font(.footnote.weight(.semibold))
    }
}

struct NumberStepper: View {
    let label: String
    let unit: String
    @Binding var value: Double
    let step: Double
    var quick: [Double] = []

    var body: some View {
        VStack(spacing: 8) {
            Text(label).font(.caption.bold()).foregroundStyle(.secondary)
            HStack(spacing: 14) {
                round("minus") { value = max(0, value - step) }
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    TextField(label, value: $value, format: .number)
                        .keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing)
                        .font(.system(size: 52, weight: .heavy).monospacedDigit())
                        .minimumScaleFactor(0.5)
                    Text(unit).font(.headline).foregroundStyle(.secondary)
                }
                .frame(maxWidth: 200)
                round("plus") { value += step }
            }
            if !quick.isEmpty {
                HStack(spacing: 8) {
                    ForEach(quick, id: \.self) { q in
                        Button { value = q } label: {
                            Text(formatNumber(q))
                                .font(.subheadline.weight(.semibold).monospacedDigit())
                                .padding(.horizontal, 12)
                                .frame(height: 38)
                                .foregroundStyle(q == value ? Color(.systemBackground) : Color.primary)
                                .background(q == value ? Color.primary : Color(.tertiarySystemFill), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func round(_ symbol: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.title2.weight(.semibold))
                .frame(width: 60, height: 60)
                .background(Color(.tertiarySystemFill), in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(symbol == "plus" ? "\(label)を増やす" : "\(label)を減らす")
    }
}
