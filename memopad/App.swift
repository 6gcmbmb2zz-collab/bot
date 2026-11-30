import SwiftUI

// MARK: - Model

struct Note: Identifiable, Codable, Equatable {
    var id: UUID = UUID()
    var title: String = ""
    var body: String = ""
    var updatedAt: Date = Date()
}

final class NoteStore: ObservableObject {
    @Published private(set) var notes: [Note] = []

    private var fileURL: URL {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        return dir.appendingPathComponent("notes.json")
    }

    init() { load() }

    func load() {
        guard let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode([Note].self, from: data) else { return }
        notes = decoded.sorted { $0.updatedAt > $1.updatedAt }
    }

    private func persist() {
        guard let data = try? JSONEncoder().encode(notes) else { return }
        try? data.write(to: fileURL, options: [.atomic])
    }

    func add(_ note: Note) {
        notes.insert(note, at: 0)
        persist()
    }

    func update(_ note: Note) {
        guard let index = notes.firstIndex(where: { $0.id == note.id }) else { return }
        notes[index] = note
        notes.sort { $0.updatedAt > $1.updatedAt }
        persist()
    }

    func delete(_ note: Note) {
        notes.removeAll { $0.id == note.id }
        persist()
    }
}

// MARK: - Palette

enum Palette {
    static let bg = Color(red: 246.0 / 255, green: 244.0 / 255, blue: 255.0 / 255)     // #F6F4FF
    static let surface = Color(red: 186.0 / 255, green: 182.0 / 255, blue: 215.0 / 255) // #BAB6D7
    static let accent = Color(red: 143.0 / 255, green: 140.0 / 255, blue: 195.0 / 255)  // #8F8CC3
    static let deep = Color(red: 81.0 / 255, green: 70.0 / 255, blue: 166.0 / 255)       // #5146A6
    static let ink = Color(red: 62.0 / 255, green: 58.0 / 255, blue: 94.0 / 255)         // #3E3A5E
}

// MARK: - List

struct ContentView: View {
    @StateObject private var store = NoteStore()
    @State private var searchText = ""
    @State private var editorTarget: EditorTarget?

    enum EditorTarget: Identifiable {
        case new
        case edit(Note)
        var id: String {
            switch self {
            case .new: return "new"
            case .edit(let note): return note.id.uuidString
            }
        }
    }

    private var filtered: [Note] {
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return store.notes }
        return store.notes.filter {
            $0.title.localizedCaseInsensitiveContains(q) || $0.body.localizedCaseInsensitiveContains(q)
        }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                Palette.bg.ignoresSafeArea()
                if filtered.isEmpty {
                    ContentUnavailableView(
                        store.notes.isEmpty ? "メモはまだありません" : "見つかりませんでした",
                        systemImage: "note.text",
                        description: Text(store.notes.isEmpty ? "下の「書く」から最初のメモを作れます" : "別の言葉で検索してみてください")
                    )
                } else {
                    ScrollView {
                        LazyVStack(spacing: 12) {
                            ForEach(filtered) { note in
                                NoteCard(note: note)
                                    .onTapGesture { editorTarget = .edit(note) }
                            }
                        }
                        .padding(16)
                    }
                }
            }
            .navigationTitle("メモ帳")
            .searchable(text: $searchText, prompt: "メモを検索")
            .toolbar {
                ToolbarItem(placement: .bottomBar) {
                    HStack {
                        Spacer()
                        Button {
                            editorTarget = .new
                        } label: {
                            Label("書く", systemImage: "square.and.pencil")
                                .font(.headline)
                                .padding(.horizontal, 18)
                                .padding(.vertical, 10)
                                .background(Palette.accent)
                                .foregroundStyle(.white)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .sheet(item: $editorTarget) { target in
                switch target {
                case .new:
                    EditorView(store: store, note: nil)
                case .edit(let note):
                    EditorView(store: store, note: note)
                }
            }
        }
        .tint(Palette.deep)
    }
}

struct NoteCard: View {
    let note: Note

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(note.title.isEmpty ? "（タイトルなし）" : note.title)
                .font(.headline)
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
            if !note.body.isEmpty {
                Text(note.body)
                    .font(.subheadline)
                    .foregroundStyle(Palette.ink.opacity(0.75))
                    .lineLimit(3)
            }
            HStack(spacing: 8) {
                Text(note.updatedAt.formatted(date: .numeric, time: .shortened))
                Text("\(note.title.count + note.body.count) 文字")
            }
            .font(.caption)
            .foregroundStyle(Palette.ink.opacity(0.55))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Color.white.opacity(0.75))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(Palette.surface, lineWidth: 1)
        )
    }
}

// MARK: - Editor

struct EditorView: View {
    @ObservedObject var store: NoteStore
    let existing: Note?
    @Environment(\.dismiss) private var dismiss
    @State private var title: String
    @State private var bodyText: String
    @State private var showSaved = false
    @State private var showDeleteConfirm = false

    init(store: NoteStore, note: Note?) {
        self.store = store
        self.existing = note
        _title = State(initialValue: note?.title ?? "")
        _bodyText = State(initialValue: note?.body ?? "")
    }

    private var isEmpty: Bool {
        title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
        bodyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            ZStack {
                Palette.bg.ignoresSafeArea()
                VStack(spacing: 12) {
                    TextField("タイトル", text: $title)
                        .font(.title3.bold())
                        .foregroundStyle(Palette.ink)
                        .padding(12)
                        .background(Color.white.opacity(0.8))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    TextEditor(text: $bodyText)
                        .foregroundStyle(Palette.ink)
                        .scrollContentBackground(.hidden)
                        .padding(8)
                        .background(Color.white.opacity(0.8))
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .padding(16)

                if showSaved {
                    VStack {
                        Spacer()
                        Label("保存しました", systemImage: "checkmark.circle.fill")
                            .font(.subheadline.bold())
                            .padding(.horizontal, 16)
                            .padding(.vertical, 10)
                            .background(Palette.deep)
                            .foregroundStyle(.white)
                            .clipShape(Capsule())
                            .padding(.bottom, 24)
                    }
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .navigationTitle(existing == nil ? "新しいメモ" : "メモを編集")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("キャンセル") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") { save() }
                        .disabled(isEmpty)
                        .font(.headline)
                }
                if existing != nil {
                    ToolbarItem(placement: .bottomBar) {
                        Button(role: .destructive) {
                            showDeleteConfirm = true
                        } label: {
                            Label("このメモを削除", systemImage: "trash")
                        }
                    }
                }
            }
            .confirmationDialog("このメモを削除しますか？", isPresented: $showDeleteConfirm, titleVisibility: .visible) {
                Button("削除する", role: .destructive) {
                    if let existing { store.delete(existing) }
                    dismiss()
                }
                Button("やめる", role: .cancel) {}
            }
            .presentationDragIndicator(.visible)
        }
    }

    private func save() {
        var note = existing ?? Note()
        note.title = title
        note.body = bodyText
        note.updatedAt = Date()
        if existing == nil {
            store.add(note)
        } else {
            store.update(note)
        }
        withAnimation { showSaved = true }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { dismiss() }
    }
}

// MARK: - App

@main
struct MemoPadApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
        }
    }
}
