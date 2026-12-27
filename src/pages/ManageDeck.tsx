import { WATERMARK_TEXT_REQUIRED, clearWatermarkTextError } from "../utils/watermarkValidation";
import React, { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useCheckDeckSlug } from "../hooks/useSlugValidation";
import { useManageDeckWorkflow } from "../hooks/useManageDeckWorkflow";
import { deckService } from "../services/deckService";
import { useAuth } from "../contexts/AuthContext";
import { normalizeSlug } from "../utils/slug";
import { TIER_CONFIG } from "../constants/tiers";
import { useTierFeatureAccess } from "../hooks/useTierEntitlements";
import { Deck } from "../types";
import { TierUpsellModal } from "../components/dashboard/TierUpsellModal";
import { upgradeSourceForFeature } from "../services/upgradeAttribution";
import { WorkspaceShell } from "../components/layout/WorkspaceShell";
import { DashboardCard } from "../components/ui/DashboardCard";
import {
  ManageDeckAccessSection,
  ManageDeckActionsSection,
  ManageDeckDetailsSection,
  ManageDeckFeedbackSection,
  ManageDeckUploadSection,
} from "../components/dashboard/manage-deck/ManageDeckSections";
import { UploadTour } from "../components/tours/UploadTour";
import { ArrowLeft } from "lucide-react";
import { WatermarkSettingsSection } from "../components/dashboard/form-sections/WatermarkSettingsSection";

function ManageDeck() {
  const [searchParams] = useSearchParams();
  const editId = searchParams.get("edit");
  const returnToRoom = searchParams.get("returnToRoom");
  const [existingDeck, setExistingDeck] = useState<Deck | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [requireEmail, setRequireEmail] = useState(false);
  const [requirePassword, setRequirePassword] = useState(false);
  const [allowDownload, setAllowDownload] = useState(false);
  const [downloadSettingTouched, setDownloadSettingTouched] = useState(false);
  const [watermarkEnabled, setWatermarkEnabled] = useState(false);
  const [watermarkText, setWatermarkText] = useState("");
  const [viewPassword, setViewPassword] = useState("");
  const [showPasswordField, setShowPasswordField] = useState(false);
  const [expiresAt, setExpiresAt] = useState<string>("");
  const [enableExpiry, setEnableExpiry] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState("");
  const [progressPercent, setProgressPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [conversionMode, setConversionMode] = useState<"raw" | "interactive">(
    "raw",
  );
  const [fileType, setFileType] = useState<string>("pdf");
  const [showUpsell, setShowUpsell] = useState(false);
  const [upsellFeature, setUpsellFeature] = useState("");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { profile: userProfile } = useAuth();
  const queryClient = useQueryClient();
  const loadDownloadSetting = React.useCallback((value: React.SetStateAction<boolean>) => {
    setDownloadSettingTouched(false);
    setAllowDownload(value);
  }, []);
  const accessControls = useTierFeatureAccess(userProfile?.tier, "access_controls", Boolean(userProfile));
  const downloadControls = useTierFeatureAccess(userProfile?.tier, "deck_downloads", Boolean(userProfile));
  const watermarkControls = useTierFeatureAccess(userProfile?.tier, "deck_watermarking", Boolean(userProfile));
  const supportsWatermark = fileType === "pdf" || conversionMode === "interactive";

  const { data: isSlugAvailable, isLoading: isCheckingSlug } = useCheckDeckSlug(
    slug,
    editId || undefined,
  );

  const { submitDeck } = useManageDeckWorkflow({
    editId,
    setExistingDeck,
    setTitle,
    setSlug,
    setDescription,
    setRequireEmail,
    setRequirePassword,
    setAllowDownload: loadDownloadSetting,
    setWatermarkEnabled,
    setWatermarkText,
    setFileType,
    setViewPassword,
    setExpiresAt,
    setEnableExpiry,
    setLoading,
    setProgress,
    setProgressPercent,
    setError,
  });

  // Clear uploadError when profile becomes available
  React.useEffect(() => {
    if (userProfile && uploadError) {
      setUploadError(null);
    }
  }, [userProfile, uploadError]);

  React.useEffect(() => {
    if (!supportsWatermark && watermarkEnabled) {
      setWatermarkEnabled(false);
    }
  }, [supportsWatermark, watermarkEnabled]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    const ext = selectedFile.name.split(".").pop()?.toLowerCase();
    const validExts = ["pdf", "ppt", "pptx", "doc", "docx", "xls", "xlsx"];

    // Ensure profile is loaded before proceeding with tier-sensitive checks
    if (!userProfile) {
      setUploadError("Loading platform profile... Please wait.");
      return;
    }

    if (!ext || !validExts.includes(ext)) {
      alert("Please select a supported file (PDF, PowerPoint, Word, or Excel).");
      return;
    }

    const currentTier = (userProfile.tier as keyof typeof TIER_CONFIG) || "FREE";
    const config = TIER_CONFIG[currentTier];

    if (selectedFile.size > config.maxViewableDocumentSizeMB * 1024 * 1024) {
      setUploadError(
        `This plan supports viewable documents up to ${config.maxViewableDocumentSizeMB} MB.`,
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    if (ext !== "pdf" && !config.allowOffice) {
      setUpsellFeature(`${ext.toUpperCase()} Support`);
      setShowUpsell(true);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setFile(selectedFile);
    setFileType(ext);

    // PowerPoint defaults to the slide-based experience; users can still pick
    // Raw to retain the original file for the Office embed viewer.
    setConversionMode(ext === "ppt" || ext === "pptx" ? "interactive" : "raw");

    const baseName = selectedFile.name.includes(".")
      ? selectedFile.name.substring(0, selectedFile.name.lastIndexOf("."))
      : selectedFile.name;

    if (!slug && !editId) {
      const generatedSlug = normalizeSlug(
        `${baseName}-${Math.random().toString(36).substring(2, 6)}`,
      );
      setSlug(generatedSlug);
    }

    if (!title && !editId) {
      setTitle(baseName);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!file && !editId) || !title || !slug) return;

    if (watermarkEnabled && !watermarkText.trim()) {
      setError(WATERMARK_TEXT_REQUIRED);
      return;
    }

    if (!isSlugAvailable && !editId) {
      setError("This URL Slug is already taken. Please enter a different one.");
      return;
    }

    await submitDeck({
      file,
      title,
      slug,
      description,
      requireEmail,
      requirePassword,
      allowDownload,
      downloadSettingTouched,
      watermarkEnabled,
      watermarkText,
      viewPassword,
      expiresAt,
      conversionMode,
      fileType,
      existingDeck,
      returnToRoom,
      queryClient,
      navigate,
    });
  };

  const handleRetryWatermark = async () => {
    if (!existingDeck?.id) return;

    setLoading(true);
    setError(null);
    setProgress("Retrying protected download...");
    try {
      await deckService.generateWatermarkedDeck(existingDeck.id);
      setExistingDeck((current) => current
        ? { ...current, watermark_status: "pending" }
        : current);
      setProgress("Watermark queued");
      queryClient.invalidateQueries({ queryKey: ["decks", userProfile?.id] });
    } catch (watermarkError) {
      console.error("Watermark retry failed:", watermarkError);
      setExistingDeck((current) => current
        ? { ...current, watermark_status: "failed" }
        : current);
      setError("The watermark could not be prepared. Please retry.");
      setProgress("");
    } finally {
      setLoading(false);
    }
  };

  return (
    <WorkspaceShell title={editId ? "Refine Deck" : "Add New Asset"}>
      <UploadTour />
      <div className="flex-1 p-4 md:p-6 max-w-4xl mx-auto w-full space-y-6">
        {/* Back + Title */}
        <div className="relative z-10 flex items-center gap-4 border-b border-ui-border pb-6">
          <button
            onClick={() =>
              navigate(returnToRoom ? `/rooms/${returnToRoom}` : "/content")
            }
            className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-[12px] border border-ui-border bg-ui-surface text-ui-muted shadow-sm transition-all hover:border-ui-primary/30 hover:bg-ui-subtle hover:text-ui-primary"
            title={returnToRoom ? "Return to Room" : "Return to Assets"}
          >
            <ArrowLeft size={18} />
          </button>
          <div className="flex-1 min-w-0">
            <h1 className="truncate text-lg font-semibold tracking-tight text-ui-text md:text-xl">
              {editId ? "Refine deck" : "Add new asset"}
            </h1>
            <p className="mt-0.5 truncate text-xs text-ui-muted">
              {editId
                ? "Update your pitch deck details and slides."
                : "Upload a document to your data room."}
            </p>
          </div>
        </div>

        <DashboardCard className="relative overflow-hidden rounded-[24px] border-ui-border bg-ui-surface p-6 md:p-8">
          <form onSubmit={handleSubmit} className="flex flex-col gap-8">
            <ManageDeckUploadSection
              editId={editId}
              file={file}
              fileType={fileType}
              loading={loading}
              conversionMode={conversionMode}
              userProfile={userProfile}
              fileInputRef={fileInputRef}
              onFileChange={handleFileChange}
              onConversionModeChange={setConversionMode}
              onUpsellRequest={(featureName) => {
                setUpsellFeature(featureName);
                setShowUpsell(true);
              }}
              disabled={!userProfile}
              error={uploadError}
            />

            <ManageDeckDetailsSection
              editId={editId}
              title={title}
              slug={slug}
              description={description}
              isCheckingSlug={isCheckingSlug}
              isSlugAvailable={isSlugAvailable}
              authHandle={userProfile?.handle}
              userProfile={userProfile}
              onTitleChange={setTitle}
              onSlugChange={(value) => setSlug(normalizeSlug(value))}
              onDescriptionChange={setDescription}
            />

            <ManageDeckAccessSection
              analyticsContext={{ source_surface: "document_editor", workspace_id: userProfile?.id, plan: userProfile?.tier, deck_id: existingDeck?.id, file_type: fileType, is_edit: Boolean(editId) }}
              requireEmail={requireEmail}
              requirePassword={requirePassword}
              allowDownload={editId && file && fileType !== "pdf" && conversionMode === "interactive" && !downloadSettingTouched
                ? false : allowDownload}
              accessUpgradeTier={accessControls.upgradeTier}
              canUseAccessControls={accessControls.access.state === "available"}
              downloadUpgradeTier={downloadControls.upgradeTier}
              canUseDownloadControls={downloadControls.access.state === "available"}
              accessControlsLoading={accessControls.isLoading}
              downloadControlsLoading={downloadControls.isLoading}
              viewPassword={viewPassword}
              showPasswordField={showPasswordField}
              enableExpiry={enableExpiry}
              expiresAt={expiresAt}
              onRequireEmailChange={setRequireEmail}
              onRequirePasswordChange={setRequirePassword}
              onAllowDownloadChange={(enabled) => {
                setDownloadSettingTouched(true);
                setAllowDownload(enabled);
              }}
              onAccessUpsell={() => {
                setUpsellFeature("Email capture, password protection and expiry");
                setShowUpsell(true);
              }}
              onDownloadUpsell={() => {
                setUpsellFeature("Download controls");
                setShowUpsell(true);
              }}
              onViewPasswordChange={setViewPassword}
              onTogglePasswordVisibility={() =>
                setShowPasswordField((value) => !value)
              }
              onEnableExpiryChange={(checked) => {
                setEnableExpiry(checked);
                if (!checked) setExpiresAt("");
              }}
              onExpiresAtChange={setExpiresAt}
            >
              <WatermarkSettingsSection
                analyticsContext={{ source_surface: "document_editor", workspace_id: userProfile?.id, plan: userProfile?.tier, deck_id: existingDeck?.id, file_type: fileType, is_edit: Boolean(editId) }}
                embedded
                enabled={watermarkEnabled}
                text={watermarkText}
                status={existingDeck?.watermark_status}
                isPdf={supportsWatermark}
                watermarkUpgradeTier={watermarkControls.upgradeTier}
                controlsLoading={watermarkControls.isPending}
                canUseWatermarking={watermarkControls.access.state === "available"}
                onEnabledChange={(next) => {
                  setWatermarkEnabled(next);
                  if (!next) setError(clearWatermarkTextError);
                }}
                onTextChange={(next) => {
                  setWatermarkText(next);
                  if (next.trim()) setError(clearWatermarkTextError);
                }}
                onUpsell={() => {
                  setUpsellFeature("Deck watermarking");
                  setShowUpsell(true);
                }}
                onRetry={existingDeck?.watermark_status === "failed" ? handleRetryWatermark : undefined}
                isRetrying={loading && progress === "Retrying protected download..."}
              />
            </ManageDeckAccessSection>

            <ManageDeckFeedbackSection
              loading={loading}
              progress={progress}
              progressPercent={progressPercent}
              error={error}
            />

            <ManageDeckActionsSection
              editId={editId}
              loading={loading}
              returnToRoom={returnToRoom}
              onCancel={() =>
                navigate(returnToRoom ? `/rooms/${returnToRoom}` : "/content")
              }
            />
          </form>
        </DashboardCard>
      </div>

      <TierUpsellModal
        isOpen={showUpsell}
        onClose={() => setShowUpsell(false)}
        featureName={upsellFeature}
        upgradeSource={upgradeSourceForFeature(upsellFeature)}
        documentContext={{ deck_id: existingDeck?.id, file_type: fileType, is_edit: Boolean(editId) }}
      />
    </WorkspaceShell>
  );
}

export default ManageDeck;
