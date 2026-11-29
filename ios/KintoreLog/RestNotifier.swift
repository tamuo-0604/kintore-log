import Foundation
import UserNotifications

/// 休憩タイマーが終わったことを、通知で知らせる係。
/// iPhone をポケットに入れていても、画面を消していても、時間になると通知（音と振動）が届く。
/// アプリを開いている間も、画面上部にバナーと音で知らせる。
enum RestNotifier {
    private static let id = "rest-timer"

    /// 終了時刻に通知を予約する。nil なら予約を取り消す。予約し直すと、前の予約は置き換わる
    static func schedule(at end: Date?) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [id])
        guard let end, end.timeIntervalSinceNow > 1 else { return }
        // 最初の 1 回だけ、通知の許可を求める画面が出る
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { return }
            let content = UNMutableNotificationContent()
            content.title = "休憩おわり"
            content.body = "次のセットへ！"
            content.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, end.timeIntervalSinceNow), repeats: false)
            center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        }
    }
}

/// アプリを開いている間に通知の時刻が来たときも、バナーと音を出すための設定
final class NotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationDelegate()

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
}
