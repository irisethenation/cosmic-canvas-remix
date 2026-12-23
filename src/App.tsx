import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import Index from "./pages/Index";
import Dashboard from "./pages/Dashboard";
import OnboardingAgreements from "./pages/OnboardingAgreements";
import OnboardingConsole from "./pages/OnboardingConsole";
import AdminOnboarding from "./pages/admin/AdminOnboarding";
import CourseDetail from "./pages/CourseDetail";
import LessonPlayer from "./pages/LessonPlayer";
import Programs from "./pages/Programs";
import About from "./pages/About";
import Contact from "./pages/Contact";
import Support from "./pages/Support";
import PaidCalls from "./pages/PaidCalls";
import Community from "./pages/Community";
import Newsletter from "./pages/Newsletter";
import Testimonials from "./pages/Testimonials";
import TestimonialDetail from "./pages/TestimonialDetail";
import ResetPassword from "./pages/ResetPassword";
import CheckoutSuccess from "./pages/CheckoutSuccess";
import AccountSettings from "./pages/AccountSettings";
import Terms from "./pages/Terms";
import RefundPolicy from "./pages/RefundPolicy";
import PrivacyNotice from "./pages/PrivacyNotice";
import AdminDashboard from "./pages/admin/AdminDashboard";
import AdminCourses from "./pages/admin/AdminCourses";
import AdminCourseDetail from "./pages/admin/AdminCourseDetail";
import AdminUsers from "./pages/admin/AdminUsers";
import AdminSubscriptions from "./pages/admin/AdminSubscriptions";
import AdminNotices from "./pages/admin/AdminNotices";
import AdminSupport from "./pages/admin/AdminSupport";
import AdminVapi from "./pages/admin/AdminVapi";
import NotFound from "./pages/NotFound";
import LitigationAcademy from "./pages/LitigationAcademy";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { AdminRoute } from "./components/AdminRoute";
import PaymentTestModeBanner from "./components/PaymentTestModeBanner";

const queryClient = new QueryClient();

const AppRoutes = () => (
  <Routes>
    <Route path="/" element={<Index />} />
    <Route path="/reset-password" element={<ResetPassword />} />
    <Route path="/programs" element={<Programs />} />
    <Route path="/about" element={<About />} />
    <Route path="/contact" element={<Contact />} />
    <Route path="/support" element={<Support />} />
    <Route path="/community" element={<Community />} />
    <Route path="/newsletter" element={<Newsletter />} />
    <Route path="/testimonials" element={<Testimonials />} />
    <Route path="/testimonials/:slug" element={<TestimonialDetail />} />
    <Route 
      path="/dashboard" 
      element={
        <ProtectedRoute>
          <Dashboard />
        </ProtectedRoute>
      } 
    />
    <Route 
      path="/onboarding/agreements" 
      element={
        <ProtectedRoute>
          <OnboardingAgreements />
        </ProtectedRoute>
      } 
    />
    <Route path="/courses/:slug" element={<CourseDetail />} />
    <Route path="/lessons/:lessonId" element={<LessonPlayer />} />
    <Route path="/checkout/success" element={<CheckoutSuccess />} />
    <Route path="/terms" element={<Terms />} />
    <Route path="/refund-policy" element={<RefundPolicy />} />
    <Route path="/privacy" element={<PrivacyNotice />} />
    <Route
      path="/account/settings"
      element={
        <ProtectedRoute>
          <AccountSettings />
        </ProtectedRoute>
      }
    />
    {/* Admin Routes */}
    <Route path="/admin" element={<AdminRoute><AdminDashboard /></AdminRoute>} />
    <Route path="/admin/courses" element={<AdminRoute><AdminCourses /></AdminRoute>} />
    <Route path="/admin/courses/:courseId" element={<AdminRoute><AdminCourseDetail /></AdminRoute>} />
    <Route path="/admin/users" element={<AdminRoute><AdminUsers /></AdminRoute>} />
    <Route path="/admin/subscriptions" element={<AdminRoute><AdminSubscriptions /></AdminRoute>} />
    <Route path="/admin/notices" element={<AdminRoute><AdminNotices /></AdminRoute>} />
    <Route path="/admin/support" element={<AdminRoute><AdminSupport /></AdminRoute>} />
    <Route
      path="/onboarding"
      element={
        <ProtectedRoute authPrompt={{
          title: "Create your student account to continue onboarding",
          description: "Sign up or sign in and you will come straight back here to pay, choose your student email and unlock your course.",
        }}>
          <OnboardingConsole />
        </ProtectedRoute>
      }
    />
    <Route path="/admin/onboarding" element={<AdminRoute><AdminOnboarding /></AdminRoute>} />
    <Route path="/admin/vapi" element={<AdminRoute><AdminVapi /></AdminRoute>} />
    {/* Protected support routes */}
    <Route 
      path="/support/paid-calls" 
      element={
        <ProtectedRoute>
          <PaidCalls />
        </ProtectedRoute>
      } 
    />
    <Route
      path="/litigation-academy"
      element={
        <ProtectedRoute>
          <LitigationAcademy />
        </ProtectedRoute>
      }
    />
    <Route path="*" element={<NotFound />} />
  </Routes>
);

const App = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <PaymentTestModeBanner />
          <AppRoutes />
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
