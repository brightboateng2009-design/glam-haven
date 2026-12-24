import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://bprkjserdzttcucuwdsz.supabase.co";
const SUPABASE_KEY = "sb_publishable_RzNx-xmB4hlit61D0TZ-Ew_xNQYQ-IC";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const STORAGE_BUCKET = "salon-services";
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_VIDEO_SIZE = 50 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/webm"];

// FIXED NETLIFY PATHS
const ADMIN_PAGE = "/admin/admin.html";
const LOGIN_PAGE = "/admin/login.html";

const byId = id => document.getElementById(id);

const showMessage = (element, text) => {
    if (element) element.textContent = text;
};

async function uploadMedia(file, allowedTypes, maxSize, label) {
    if (!file) throw new Error(`Please select ${label}.`);

    if (!allowedTypes.includes(file.type)) {
        throw new Error("Unsupported file type.");
    }

    if (file.size > maxSize) {
        throw new Error(`${label} size is too large.`);
    }

    const extension = file.name.split(".").pop().toLowerCase();
    const path = `${crypto.randomUUID()}.${extension}`;

    const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(path, file, {
            contentType: file.type,
            upsert: false
        });

    if (error) throw error;
    if (!data?.path) throw new Error("Upload did not return a file path.");

    const { data: publicData } = supabase.storage
        .from(STORAGE_BUCKET)
        .getPublicUrl(data.path);

    if (!publicData?.publicUrl) {
        throw new Error("Could not create a public media URL.");
    }

    return publicData.publicUrl;
}

const uploadServiceImage = file =>
    uploadMedia(file, IMAGE_TYPES, MAX_IMAGE_SIZE, "an image");

async function uploadGalleryMedia(file) {
    const isImage = IMAGE_TYPES.includes(file?.type);
    const isVideo = VIDEO_TYPES.includes(file?.type);

    if (!isImage && !isVideo) {
        throw new Error("Select a JPG, PNG, WebP, MP4 or WebM file.");
    }

    const url = await uploadMedia(
        file,
        isImage ? IMAGE_TYPES : VIDEO_TYPES,
        isImage ? MAX_IMAGE_SIZE : MAX_VIDEO_SIZE,
        isImage ? "an image" : "a video"
    );

    return {
        url,
        mediaType: isImage ? "image" : "video"
    };
}

async function deleteStorageMedia(mediaUrl) {
    if (!mediaUrl) return;

    try {
        const marker = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
        const position = mediaUrl.indexOf(marker);

        if (position < 0) return;

        const path = decodeURIComponent(
            mediaUrl.substring(position + marker.length)
        );

        if (!path) return;

        const { error } = await supabase.storage
            .from(STORAGE_BUCKET)
            .remove([path]);

        if (error) {
            console.warn("Storage cleanup error:", error.message);
        }
    } catch (error) {
        console.warn("Storage cleanup error:", error);
    }
}

// ========================================
// LOGIN PAGE
// ========================================

const loginForm = byId("loginForm");

if (loginForm) {
    loginForm.addEventListener("submit", async event => {
        event.preventDefault();

        const message = byId("message");
        const submitButton = loginForm.querySelector('[type="submit"]');

        showMessage(message, "Signing in...");

        if (submitButton) submitButton.disabled = true;

        try {
            const email = byId("email")?.value.trim();
            const password = byId("password")?.value;

            if (!email || !password) {
                throw new Error("Enter your email and password.");
            }

            const { error } = await supabase.auth.signInWithPassword({
                email,
                password
            });

            if (error) throw error;

            window.location.replace(ADMIN_PAGE);

        } catch (error) {
            showMessage(message, error.message || "Sign-in failed.");

            if (submitButton) submitButton.disabled = false;
        }
    });
}

// ========================================
// ADMIN DASHBOARD
// ========================================

const dashboard = byId("dashboardContent");

if (dashboard) {
    const message = byId("message");
    const servicesList = byId("servicesList");
    const appointmentsList = byId("appointmentsList");
    const refreshButton = byId("refreshAppointments");

    const serviceForm = byId("serviceForm");
    const saveServiceButton = byId("saveServiceButton");

    const galleryForm = byId("galleryForm");
    const galleryTitle = byId("galleryTitle");
    const galleryImage = byId("galleryImage");
    const galleryPreview = byId("galleryPreview");
    const galleryVideoPreview = byId("galleryVideoPreview");
    const galleryList = byId("galleryList");
    const galleryMessage = byId("galleryMessage");
    const saveGalleryButton = byId("saveGalleryButton");
    const galleryFormTitle = byId("galleryFormTitle");
    const cancelGalleryEdit = byId("cancelGalleryEdit");

    let editingGalleryId = null;
    let editingGalleryImageUrl = null;
    let editingGalleryVideoUrl = null;
    let editingGalleryMediaType = "image";
    let previewObjectUrl = null;

    // ========================================
    // CHECK ADMIN ACCESS
    // ========================================

    async function checkAdmin() {
        try {
            const {
                data: { user },
                error: authError
            } = await supabase.auth.getUser();

            if (authError || !user) {
                window.location.replace(LOGIN_PAGE);
                return false;
            }

            const { data, error } = await supabase
                .from("admin_profiles")
                .select("user_id")
                .eq("user_id", user.id)
                .maybeSingle();

            if (error) throw error;

            if (!data) {
                await supabase.auth.signOut();

                alert("You are not authorised to access this dashboard.");

                window.location.replace(LOGIN_PAGE);
                return false;
            }

            dashboard.hidden = false;

            return true;

        } catch (error) {
            console.error("Admin access check failed:", error);

            alert("Could not verify admin access: " + error.message);

            window.location.replace(LOGIN_PAGE);

            return false;
        }
    }

    // ========================================
    // DATE FORMATTING
    // ========================================

    function formatSalonDateTime(dateString) {
        return new Intl.DateTimeFormat("en-US", {
            timeZone: "America/New_York",
            dateStyle: "medium",
            timeStyle: "short"
        }).format(new Date(dateString));
    }

    // ========================================
    // DASHBOARD OVERVIEW
    // ========================================

    async function loadOverview(existingAppointments) {
        let appointments = existingAppointments;

        if (!appointments) {
            const { data, error } = await supabase
                .from("appointments")
                .select("status");

            if (error) {
                console.error("Booking statistics:", error.message);
                return;
            }

            appointments = data || [];
        }

        const { count, error } = await supabase
            .from("services")
            .select("*", {
                count: "exact",
                head: true
            })
            .eq("is_active", true);

        if (error) {
            console.error("Service statistics:", error.message);
        }

        if (byId("totalBookings")) {
            byId("totalBookings").textContent = appointments.length;
        }

        if (byId("pendingBookings")) {
            byId("pendingBookings").textContent =
                appointments.filter(a => a.status === "pending").length;
        }

        if (byId("confirmedBookings")) {
            byId("confirmedBookings").textContent =
                appointments.filter(a => a.status === "confirmed").length;
        }

        if (byId("totalServices")) {
            byId("totalServices").textContent = count ?? 0;
        }
    }

    // ========================================
    // LOAD SALON SERVICES
    // ========================================

    async function loadServices() {
        if (!servicesList) return;

        servicesList.textContent = "Loading services...";

        const { data, error } = await supabase
            .from("services")
            .select("*")
            .order("created_at", {
                ascending: false
            });

        if (error) {
            servicesList.textContent =
                "Could not load services: " + error.message;
            return;
        }

        servicesList.innerHTML = "";

        if (!data?.length) {
            servicesList.textContent = "No services added yet.";
        }

        (data || []).forEach(service => {
            const item = document.createElement("div");
            item.className = "service";

            const name = document.createElement("h3");
            name.textContent = service.name;

            const category = document.createElement("p");
            category.textContent =
                "Category: " + (service.category || "Not assigned");

            const description = document.createElement("p");
            description.textContent =
                service.description || "No description provided.";

            const duration = document.createElement("p");
            duration.textContent =
                `Duration: ${service.duration_minutes} minutes`;

            const status = document.createElement("span");

            status.className =
                "service-status " +
                (service.is_active ? "active-status" : "inactive-status");

            status.textContent = service.is_active
                ? "ACTIVE"
                : "REMOVED FROM WEBSITE";

            item.append(name, category, description, duration, status);

            if (service.image_url) {
                const image = document.createElement("img");

                image.src = service.image_url;
                image.alt = service.name;
                image.loading = "lazy";

                item.appendChild(image);

            } else {
                const noImage = document.createElement("p");

                noImage.textContent =
                    "No hairstyle image uploaded yet.";

                item.appendChild(noImage);
            }

            const actions = document.createElement("div");
            actions.className = "service-actions";

            const imageButton = document.createElement("button");

            imageButton.type = "button";
            imageButton.className = "image-button";

            imageButton.textContent = service.image_url
                ? "Change Image"
                : "Upload Image";

            const imageInput = document.createElement("input");

            imageInput.type = "file";
            imageInput.accept = "image/jpeg,image/png,image/webp";
            imageInput.hidden = true;

            imageInput.addEventListener("change", async () => {
                const file = imageInput.files?.[0];

                if (!file) return;

                imageButton.disabled = true;
                imageButton.textContent = "Uploading...";

                try {
                    const imageUrl = await uploadServiceImage(file);

                    const {
                        data: saved,
                        error: saveError
                    } = await supabase
                        .from("services")
                        .update({
                            image_url: imageUrl
                        })
                        .eq("id", service.id)
                        .select("id,image_url")
                        .maybeSingle();

                    if (saveError) throw saveError;

                    if (!saved?.image_url) {
                        throw new Error(
                            "Image uploaded, but its URL was not saved. Check permissions."
                        );
                    }

                    alert("Image uploaded and saved successfully!");

                    await loadServices();

                } catch (error) {
                    alert("Image upload failed: " + error.message);

                    imageButton.disabled = false;

                    imageButton.textContent = service.image_url
                        ? "Change Image"
                        : "Upload Image";
                }
            });

            imageButton.addEventListener("click", () => {
                imageInput.click();
            });

            actions.append(imageButton, imageInput);

            const toggleButton = document.createElement("button");

            toggleButton.type = "button";

            toggleButton.className = service.is_active
                ? "remove-button"
                : "restore-button";

            toggleButton.textContent = service.is_active
                ? "Remove Service"
                : "Restore Service";

            toggleButton.addEventListener("click", async () => {
                const action = service.is_active ? "remove" : "restore";

                if (!confirm(
                    `Are you sure you want to ${action} ${service.name}?`
                )) {
                    return;
                }

                toggleButton.disabled = true;
                toggleButton.textContent = "Updating...";

                const {
                    data: saved,
                    error: saveError
                } = await supabase
                    .from("services")
                    .update({
                        is_active: !service.is_active
                    })
                    .eq("id", service.id)
                    .select("id")
                    .maybeSingle();

                if (saveError || !saved) {
                    alert(
                        "Could not update service: " +
                        (saveError?.message || "Check admin permissions.")
                    );

                    toggleButton.disabled = false;

                    toggleButton.textContent = service.is_active
                        ? "Remove Service"
                        : "Restore Service";

                    return;
                }

                alert(
                    service.is_active
                        ? "Service removed from the public website."
                        : "Service restored successfully."
                );

                await loadServices();
            });

            actions.appendChild(toggleButton);
            item.appendChild(actions);
            servicesList.appendChild(item);
        });

        await loadOverview();
    }

    // ========================================
    // APPOINTMENTS
    // ========================================

    async function updateAppointmentStatus(id, newStatus) {
        const {
            data,
            error
        } = await supabase
            .from("appointments")
            .update({
                status: newStatus
            })
            .eq("id", id)
            .select("id")
            .maybeSingle();

        if (error || !data) {
            alert(
                "Could not update appointment: " +
                (error?.message || "Check admin permissions.")
            );

            return;
        }

        alert("Appointment " + newStatus + " successfully.");

        await loadAppointments();
    }

    async function loadAppointments() {
        if (!appointmentsList) return;

        appointmentsList.textContent = "Loading appointments...";

        const {
            data,
            error
        } = await supabase
            .from("appointments")
            .select(`
                id,
                customer_name,
                customer_email,
                customer_phone,
                starts_at,
                ends_at,
                status,
                services ( name )
            `)
            .order("starts_at", {
                ascending: true
            });

        if (error) {
            appointmentsList.textContent = "Error: " + error.message;
            return;
        }

        appointmentsList.innerHTML = "";

        if (!data?.length) {
            appointmentsList.textContent =
                "No appointments have been submitted yet.";
        }

        (data || []).forEach(appointment => {
            const item = document.createElement("div");
            item.className = "appointment";

            const name = document.createElement("h3");
            name.textContent =
                appointment.customer_name || "Customer";

            const service = document.createElement("p");
            service.textContent =
                "Hairstyle: " +
                (appointment.services?.name || "Unavailable");

            const email = document.createElement("p");
            email.textContent =
                "Email: " +
                (appointment.customer_email || "Not provided");

            const phone = document.createElement("p");
            phone.textContent =
                "Phone: " +
                (appointment.customer_phone || "Not provided");

            const date = document.createElement("p");
            date.textContent =
                "Date and time: " +
                formatSalonDateTime(appointment.starts_at);

            const status = document.createElement("span");

            status.className =
                "status status-" + appointment.status;

            status.textContent = appointment.status;

            item.append(name, service, email, phone, date, status);

            const actions = document.createElement("div");
            actions.className = "appointment-actions";

            if (appointment.status === "pending") {
                const confirmButton =
                    document.createElement("button");

                confirmButton.type = "button";
                confirmButton.textContent = "Confirm Appointment";

                confirmButton.addEventListener("click", () => {
                    updateAppointmentStatus(
                        appointment.id,
                        "confirmed"
                    );
                });

                actions.appendChild(confirmButton);
            }

            if (["pending", "confirmed"].includes(appointment.status)) {
                const cancelButton =
                    document.createElement("button");

                cancelButton.type = "button";
                cancelButton.textContent = "Cancel Appointment";
                cancelButton.className = "cancel-button";

                cancelButton.addEventListener("click", () => {
                    if (
                        confirm(
                            "Are you sure you want to cancel this appointment?"
                        )
                    ) {
                        updateAppointmentStatus(
                            appointment.id,
                            "cancelled"
                        );
                    }
                });

                actions.appendChild(cancelButton);
            }

            item.appendChild(actions);
            appointmentsList.appendChild(item);
        });

        await loadOverview(data || []);
    }

    // ========================================
    // ADD NEW SERVICE
    // ========================================

    if (serviceForm) {
        serviceForm.addEventListener("submit", async event => {
            event.preventDefault();

            showMessage(message, "Saving service...");

            if (saveServiceButton) {
                saveServiceButton.disabled = true;
            }

            try {
                const name = byId("serviceName").value.trim();
                const category = byId("serviceCategory").value;
                const description = byId("description").value.trim();
                const duration = Number(byId("duration").value);
                const file = byId("serviceImage")?.files?.[0];

                if (!name) {
                    throw new Error("Please enter the hairstyle name.");
                }

                if (!category) {
                    throw new Error("Please select a service category.");
                }

                if (!Number.isInteger(duration) || duration < 1) {
                    throw new Error("Please enter a valid service duration.");
                }

                let imageUrl = null;

                if (file) {
                    showMessage(message, "Uploading hairstyle image...");
                    imageUrl = await uploadServiceImage(file);
                }

                showMessage(message, "Saving service details...");

                const {
                    data,
                    error
                } = await supabase
                    .from("services")
                    .insert({
                        name,
                        category,
                        description,
                        duration_minutes: duration,
                        image_url: imageUrl,
                        is_active: true
                    })
                    .select("id,name,image_url")
                    .single();

                if (error) throw error;

                if (!data) {
                    throw new Error(
                        "Service was not returned by the database."
                    );
                }

                showMessage(message, "Service added successfully!");

                serviceForm.reset();

                await loadServices();
                await loadOverview();

            } catch (error) {
                console.error("Service saving error:", error);

                showMessage(
                    message,
                    "Could not save service: " + error.message
                );

            } finally {
                if (saveServiceButton) {
                    saveServiceButton.disabled = false;
                }
            }
        });
    }

    // ========================================
    // GALLERY PREVIEW
    // ========================================

    function clearGalleryPreview() {
        if (previewObjectUrl) {
            URL.revokeObjectURL(previewObjectUrl);
            previewObjectUrl = null;
        }

        if (galleryPreview) {
            galleryPreview.style.display = "none";
            galleryPreview.removeAttribute("src");
        }

        if (galleryVideoPreview) {
            galleryVideoPreview.pause();
            galleryVideoPreview.style.display = "none";
            galleryVideoPreview.removeAttribute("src");
            galleryVideoPreview.load();
        }
    }

    if (galleryImage) {
        galleryImage.addEventListener("change", () => {
            clearGalleryPreview();

            const file = galleryImage.files?.[0];

            if (!file) return;

            const isImage = IMAGE_TYPES.includes(file.type);
            const isVideo = VIDEO_TYPES.includes(file.type);

            if (!isImage && !isVideo) {
                showMessage(
                    galleryMessage,
                    "Select a JPG, PNG, WebP, MP4 or WebM file."
                );

                galleryImage.value = "";
                return;
            }

            if (
                file.size >
                (isImage ? MAX_IMAGE_SIZE : MAX_VIDEO_SIZE)
            ) {
                showMessage(
                    galleryMessage,
                    isImage
                        ? "Image size must not exceed 5 MB."
                        : "Video size must not exceed 50 MB."
                );

                galleryImage.value = "";
                return;
            }

            previewObjectUrl = URL.createObjectURL(file);

            if (isImage && galleryPreview) {
                galleryPreview.src = previewObjectUrl;
                galleryPreview.style.display = "block";
            }

            if (isVideo && galleryVideoPreview) {
                galleryVideoPreview.src = previewObjectUrl;
                galleryVideoPreview.style.display = "block";
                galleryVideoPreview.load();
            }

            showMessage(galleryMessage, "");
        });
    }

    // ========================================
    // RESET GALLERY FORM
    // ========================================

    function resetGalleryForm() {
        galleryForm?.reset();

        editingGalleryId = null;
        editingGalleryImageUrl = null;
        editingGalleryVideoUrl = null;
        editingGalleryMediaType = "image";

        if (galleryImage) {
            galleryImage.required = true;
        }

        if (galleryFormTitle) {
            galleryFormTitle.textContent =
                "Add a Gallery Photo or Video";
        }

        if (saveGalleryButton) {
            saveGalleryButton.textContent =
                "Upload Gallery Media";
        }

        if (cancelGalleryEdit) {
            cancelGalleryEdit.hidden = true;
        }

        clearGalleryPreview();

        showMessage(galleryMessage, "");
    }

    cancelGalleryEdit?.addEventListener(
        "click",
        resetGalleryForm
    );

    // ========================================
    // LOAD GALLERY
    // ========================================

    async function loadGallery() {
        if (!galleryList) return;

        galleryList.textContent = "Loading gallery media...";

        const {
            data,
            error
        } = await supabase
            .from("gallery")
            .select("*")
            .order("created_at", {
                ascending: false
            });

        if (error) {
            galleryList.textContent =
                "Could not load gallery: " + error.message;

            console.error(error);
            return;
        }

        galleryList.innerHTML = "";

        if (!data?.length) {
            const empty = document.createElement("p");

            empty.className = "gallery-empty";

            empty.textContent =
                "No gallery photos or videos yet. Upload your first item above.";

            galleryList.appendChild(empty);

            return;
        }

        data.forEach(photo => {
            const item = document.createElement("div");
            item.className = "gallery-item";

            const mediaType = photo.media_type || "image";

            if (mediaType === "video" && photo.video_url) {
                const video = document.createElement("video");

                video.src = photo.video_url;
                video.controls = true;
                video.preload = "metadata";
                video.playsInline = true;

                item.appendChild(video);

            } else if (photo.image_url) {
                const image = document.createElement("img");

                image.src = photo.image_url;
                image.alt = photo.title || "Gallery photo";
                image.loading = "lazy";

                item.appendChild(image);

            } else {
                const missing = document.createElement("p");

                missing.className = "gallery-empty";
                missing.textContent = "Media file unavailable.";

                item.appendChild(missing);
            }

            const title = document.createElement("h3");

            title.textContent = photo.title || "Untitled";

            item.appendChild(title);

            const typeLabel = document.createElement("p");

            typeLabel.style.cssText =
                "color:#a99b83;font-size:12px;padding:0 12px";

            typeLabel.textContent =
                mediaType === "video" ? "VIDEO" : "PHOTO";

            item.appendChild(typeLabel);

            const actions = document.createElement("div");
            actions.className = "gallery-actions";

            const editButton = document.createElement("button");

            editButton.type = "button";
            editButton.className = "gallery-edit-button";
            editButton.textContent = "Edit";

            editButton.addEventListener("click", () => {
                editingGalleryId = photo.id;
                editingGalleryImageUrl = photo.image_url || null;
                editingGalleryVideoUrl = photo.video_url || null;
                editingGalleryMediaType = mediaType;

                galleryTitle.value = photo.title || "";
                galleryImage.value = "";
                galleryImage.required = false;

                galleryFormTitle.textContent = "Edit Gallery Media";

                saveGalleryButton.textContent = "Save Changes";

                cancelGalleryEdit.hidden = false;

                clearGalleryPreview();

                if (mediaType === "video" && photo.video_url) {
                    galleryVideoPreview.src = photo.video_url;
                    galleryVideoPreview.style.display = "block";
                    galleryVideoPreview.load();

                } else if (photo.image_url) {
                    galleryPreview.src = photo.image_url;
                    galleryPreview.style.display = "block";
                }

                showMessage(
                    galleryMessage,
                    "Change the caption or select a new photo or video."
                );

                galleryForm.scrollIntoView({
                    behavior: "smooth",
                    block: "start"
                });
            });

            const deleteButton = document.createElement("button");

            deleteButton.type = "button";
            deleteButton.className = "gallery-delete-button";
            deleteButton.textContent = "Delete";

            deleteButton.addEventListener("click", async () => {
                if (
                    !confirm(
                        `Are you sure you want to delete "${photo.title}" from the gallery?`
                    )
                ) {
                    return;
                }

                deleteButton.disabled = true;
                deleteButton.textContent = "Deleting...";

                try {
                    const {
                        data: deleted,
                        error: deleteError
                    } = await supabase
                        .from("gallery")
                        .delete()
                        .eq("id", photo.id)
                        .select("id,image_url,video_url")
                        .maybeSingle();

                    if (deleteError) throw deleteError;

                    if (!deleted) {
                        throw new Error(
                            "Item was not deleted. Check administrator permissions."
                        );
                    }

                    await deleteStorageMedia(deleted.image_url);
                    await deleteStorageMedia(deleted.video_url);

                    alert("Gallery item deleted successfully.");

                    await loadGallery();

                } catch (error) {
                    alert(
                        "Could not delete gallery item: " + error.message
                    );

                    deleteButton.disabled = false;
                    deleteButton.textContent = "Delete";
                }
            });

            actions.append(editButton, deleteButton);

            item.appendChild(actions);

            galleryList.appendChild(item);
        });
    }

    // ========================================
    // ADD OR UPDATE GALLERY MEDIA
    // ========================================

    if (galleryForm) {
        galleryForm.addEventListener("submit", async event => {
            event.preventDefault();

            if (saveGalleryButton) {
                saveGalleryButton.disabled = true;
            }

            const title = galleryTitle.value.trim();
            const file = galleryImage.files?.[0];

            let newlyUploadedUrl = null;

            try {
                if (!title) {
                    throw new Error(
                        "Please enter a hairstyle name or caption."
                    );
                }

                if (!editingGalleryId && !file) {
                    throw new Error(
                        "Please select a gallery photo or video."
                    );
                }

                let imageUrl = editingGalleryImageUrl;
                let videoUrl = editingGalleryVideoUrl;
                let mediaType = editingGalleryMediaType;

                if (file) {
                    showMessage(
                        galleryMessage,
                        "Uploading gallery media..."
                    );

                    const uploaded = await uploadGalleryMedia(file);

                    newlyUploadedUrl = uploaded.url;
                    mediaType = uploaded.mediaType;

                    imageUrl =
                        mediaType === "image"
                            ? uploaded.url
                            : null;

                    videoUrl =
                        mediaType === "video"
                            ? uploaded.url
                            : null;
                }

                if (mediaType === "image" && !imageUrl) {
                    throw new Error("Gallery image is missing.");
                }

                if (mediaType === "video" && !videoUrl) {
                    throw new Error("Gallery video is missing.");
                }

                showMessage(
                    galleryMessage,
                    "Saving gallery information..."
                );

                const galleryData = {
                    title,
                    image_url:
                        mediaType === "image" ? imageUrl : null,
                    video_url:
                        mediaType === "video" ? videoUrl : null,
                    media_type: mediaType
                };

                const result = editingGalleryId
                    ? await supabase
                        .from("gallery")
                        .update(galleryData)
                        .eq("id", editingGalleryId)
                        .select(
                            "id,title,image_url,video_url,media_type"
                        )
                        .maybeSingle()

                    : await supabase
                        .from("gallery")
                        .insert({
                            ...galleryData,
                            is_active: true
                        })
                        .select(
                            "id,title,image_url,video_url,media_type"
                        )
                        .single();

                if (result.error) throw result.error;

                if (!result.data) {
                    throw new Error(
                        "Supabase did not confirm that the gallery media was saved."
                    );
                }

                if (editingGalleryId && file) {
                    const oldUrl =
                        editingGalleryMediaType === "video"
                            ? editingGalleryVideoUrl
                            : editingGalleryImageUrl;

                    if (oldUrl && oldUrl !== newlyUploadedUrl) {
                        await deleteStorageMedia(oldUrl);
                    }
                }

                showMessage(
                    galleryMessage,
                    editingGalleryId
                        ? "Gallery item updated successfully!"
                        : "Gallery item uploaded successfully!"
                );

                alert(galleryMessage.textContent);

                resetGalleryForm();

                await loadGallery();

            } catch (error) {
                console.error("Gallery saving error:", error);

                if (newlyUploadedUrl) {
                    await deleteStorageMedia(newlyUploadedUrl);
                }

                showMessage(
                    galleryMessage,
                    "Gallery error: " + error.message
                );

            } finally {
                if (saveGalleryButton) {
                    saveGalleryButton.disabled = false;
                }
            }
        });
    }

    // ========================================
    // REFRESH APPOINTMENTS
    // ========================================

    refreshButton?.addEventListener(
        "click",
        loadAppointments
    );

    // ========================================
    // DASHBOARD NAVIGATION
    // ========================================

    document
        .querySelectorAll(".nav-button[data-section]")
        .forEach(button => {
            button.addEventListener("click", () => {
                const sectionId = button.dataset.section;

                document
                    .querySelectorAll(".content-section")
                    .forEach(section => {
                        section.classList.remove("active");
                    });

                document
                    .querySelectorAll(".nav-button[data-section]")
                    .forEach(nav => {
                        nav.classList.remove("active");
                    });

                const selected = byId(sectionId);

                if (!selected) return;

                selected.classList.add("active");
                button.classList.add("active");

                const titles = {
                    overview: "Dashboard Overview",
                    appointments: "Appointment Management",
                    services: "Salon Services",
                    gallery: "Gallery Management"
                };

                if (byId("pageTitle")) {
                    byId("pageTitle").textContent =
                        titles[sectionId] || "Dashboard";
                }

                if (sectionId === "appointments") {
                    loadAppointments();
                }

                if (sectionId === "services") {
                    loadServices();
                }

                if (sectionId === "gallery") {
                    loadGallery();
                }

                if (sectionId === "overview") {
                    loadOverview();
                }
            });
        });

    // ========================================
    // LOG OUT
    // ========================================

    byId("logoutButton")?.addEventListener("click", async () => {
        await supabase.auth.signOut();

        window.location.replace(LOGIN_PAGE);
    });

    // ========================================
    // START DASHBOARD
    // ========================================

    checkAdmin().then(async isAdmin => {
        if (isAdmin) {
            await loadServices();
            await loadOverview();
        }
    });
}