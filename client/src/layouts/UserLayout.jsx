import { useCallback, useEffect, useState } from "react";
import { toast } from "../utils/toast";
import Sidebar from "../components/Sidebar";
import { getUser } from "../utils/auth";
import { readSidebarCollapsed, writeSidebarCollapsed } from "../utils/sidebarPreference";
import NavBar from "../components/NavBar";
import { chimeFor, listenForFirstAction, onSoundReady } from "../utils/notificationSound";
import AiAssistant from "../components/AiAssistant";
import {
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../api/leaveApi";

// Kept outside the component so moving between pages does not toast the same notification again.
const toastedNotifications = new Set();
let pollingUserId = null;
// The last list read, for the chime that is waiting for the browser to allow sound.
let lastRead = { userId: null, list: [] };
let waitingForClick = false;
let askedForClick = false;

// One quiet chime for the unread notifications this device has not handled yet.
const sound = async () => {
  const result = await chimeFor(lastRead.list, { userId: lastRead.userId });
  waitingForClick = result === "blocked";
  if (waitingForClick && !askedForClick) {
    askedForClick = true;
    toast.info("Your browser holds sound until the page is used. Click anywhere on the page to allow notification sounds.", { autoClose: 8000 });
  }
};

const UserLayout = ({ children }) => {
  const [notifications, setNotifications] = useState([]);

  useEffect(() => {
    listenForFirstAction();
    const stopWaiting = onSoundReady(() => { if (waitingForClick) sound(); });
    let active = true;
    const pollNotifications = async () => {
      try {
        const response = await getNotifications();
        if (!active) return;
        const latest = response.data.data || [];
        setNotifications(latest);

        const userId = getUser()?._id ?? getUser()?.id;
        lastRead = { userId, list: latest };
        // Unread ones chime even if they were created before the app was opened.
        await sound();

        // On the first load only remember what exists; toast only what arrives afterwards.
        const fresh = latest.filter(
          (notification) =>
            !notification.isRead && !toastedNotifications.has(notification.id),
        );
        latest.forEach((notification) => toastedNotifications.add(notification.id));
        if (pollingUserId !== userId) {
          pollingUserId = userId;
          return;
        }

        if (fresh.some((notification) => notification.type?.startsWith("leave_"))) {
          window.dispatchEvent(new Event("leave-notification"));
        }
        for (const notification of fresh) {
          const showToast =
            notification.type === "leave_approved"
              ? toast.success
              : notification.type === "leave_rejected"
                ? toast.error
                : toast.info;
          showToast(`${notification.title}: ${notification.message}`, {
            toastId: `notification:${notification.id}`,
            autoClose: 7000,
          });
          if ("Notification" in window) {
            let permission = Notification.permission;
            if (permission === "default") {
              permission = await Notification.requestPermission();
            }
            if (permission === "granted") {
              new Notification(notification.title, {
                body: notification.message,
              });
            }
          }
        }
      } catch {
        // Notification polling must not interrupt the current page.
      }
    };

    pollNotifications();
    const timer = window.setInterval(pollNotifications, 10000);
    return () => {
      active = false;
      stopWaiting();
      window.clearInterval(timer);
    };
  }, []);

  const markRead = useCallback(async (id) => {
    setNotifications((current) =>
      current.map((notification) =>
        notification.id === id ? { ...notification, isRead: true } : notification,
      ),
    );
    try {
      await markNotificationRead(id);
    } catch {
      // The next poll restores the server state if this failed.
    }
  }, []);

  const markAllRead = useCallback(async () => {
    setNotifications((current) =>
      current.map((notification) => ({ ...notification, isRead: true })),
    );
    try {
      await markAllNotificationsRead();
    } catch {
      // The next poll restores the server state if this failed.
    }
  }, []);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((current) => {
      writeSidebarCollapsed(!current);
      return !current;
    });
  }, []);

  return (
    <div className="app-bg h-screen overflow-hidden bg-slate-100 flex">
      <Sidebar collapsed={sidebarCollapsed} onToggleCollapsed={toggleSidebar} />

      <div
        data-testid="app-content"
        // The extra space at the bottom lets the last controls scroll clear of the assistant button.
        className={`relative min-w-0 flex-1 h-screen overflow-y-auto px-6 pb-24 transition-[margin] duration-300 ease-in-out motion-reduce:transition-none ${
          sidebarCollapsed ? "sm:ml-20" : "sm:ml-64"
        }`}
      >
        <NavBar
          notifications={notifications}
          onRead={markRead}
          onReadAll={markAllRead}
        />
        {children}
      </div>
      {getUser()?.role === "HR" && <AiAssistant />}
    </div>
  );
};

export default UserLayout;
