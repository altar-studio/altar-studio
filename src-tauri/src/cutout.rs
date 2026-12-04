//! "Remove background" for photos: the subject's mask from Apple Vision
//! (`VNGenerateForegroundInstanceMaskRequest`, macOS 14+; the engine behind "Lift subject" in
//! Photos). Built into macOS: no model to ship or download. Logos and graphics on a plain
//! background are keyed in the webview instead (src/lib/bgRemove.ts), on every platform.

use crate::error::{AppError, AppResult};

/// Body: an encoded image (PNG or JPEG), already upright. Returns `[width u32 LE][height u32 LE]`
/// followed by one byte per pixel (0 = background … 255 = subject), at the image's size.
#[tauri::command(async)]
pub fn image_subject_mask(request: tauri::ipc::Request) -> AppResult<tauri::ipc::Response> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::invalid("Expected raw image bytes"));
    };
    let (w, h, mask) = subject_mask(bytes)?;
    let mut out = Vec::with_capacity(8 + mask.len());
    out.extend_from_slice(&(w as u32).to_le_bytes());
    out.extend_from_slice(&(h as u32).to_le_bytes());
    out.extend_from_slice(&mask);
    Ok(tauri::ipc::Response::new(out))
}

#[cfg(not(target_os = "macos"))]
fn subject_mask(_bytes: &[u8]) -> AppResult<(usize, usize, Vec<u8>)> {
    Err(AppError::invalid("Cutting a subject out of a photo is only available on macOS for now"))
}

#[cfg(target_os = "macos")]
fn subject_mask(bytes: &[u8]) -> AppResult<(usize, usize, Vec<u8>)> {
    use objc2::AnyThread;
    use objc2::runtime::AnyClass;
    use objc2_core_video::{
        CVPixelBufferGetBaseAddress, CVPixelBufferGetBytesPerRow, CVPixelBufferGetHeight, CVPixelBufferGetPixelFormatType,
        CVPixelBufferGetWidth, CVPixelBufferLockBaseAddress, CVPixelBufferLockFlags, CVPixelBufferUnlockBaseAddress,
        kCVPixelFormatType_OneComponent32Float,
    };
    use objc2_foundation::{NSArray, NSData, NSDictionary};
    use objc2_vision::{VNGenerateForegroundInstanceMaskRequest, VNImageRequestHandler, VNRequest};

    // The app runs on macOS versions from before the request existed (it arrived in macOS 14).
    if AnyClass::get(c"VNGenerateForegroundInstanceMaskRequest").is_none() {
        return Err(AppError::invalid("Cutting a subject out of a photo needs macOS 14 (Sonoma) or later"));
    }

    objc2::rc::autoreleasepool(|_| {
        let data = NSData::with_bytes(bytes);
        let handler = VNImageRequestHandler::initWithData_options(VNImageRequestHandler::alloc(), &data, &NSDictionary::new());
        let request = unsafe { VNGenerateForegroundInstanceMaskRequest::new() };
        let as_request: &VNRequest = &request;
        handler
            .performRequests_error(&NSArray::from_slice(&[as_request]))
            .map_err(|e| AppError::invalid(format!("Vision could not read this image: {}", e.localizedDescription())))?;
        let observation = unsafe { request.results() }
            .and_then(|r| r.firstObject())
            .ok_or_else(|| AppError::invalid("No subject found in this image"))?;
        let buffer = unsafe {
            let instances = observation.allInstances();
            observation.generateScaledMaskForImageForInstances_fromRequestHandler_error(&instances, &handler)
        }
        .map_err(|e| AppError::invalid(format!("Vision could not make a mask: {}", e.localizedDescription())))?;

        if CVPixelBufferGetPixelFormatType(&buffer) != kCVPixelFormatType_OneComponent32Float {
            return Err(AppError::invalid("Vision returned a mask in an unexpected format"));
        }
        unsafe { CVPixelBufferLockBaseAddress(&buffer, CVPixelBufferLockFlags::ReadOnly) };
        let (w, h, row_bytes) = (CVPixelBufferGetWidth(&buffer), CVPixelBufferGetHeight(&buffer), CVPixelBufferGetBytesPerRow(&buffer));
        let base = CVPixelBufferGetBaseAddress(&buffer) as *const u8;
        let mut mask = Vec::with_capacity(w * h);
        if !base.is_null() {
            for y in 0..h {
                // SAFETY: the buffer is locked; each row holds `w` f32 values within `row_bytes`.
                let row = unsafe { std::slice::from_raw_parts(base.add(y * row_bytes) as *const f32, w) };
                mask.extend(row.iter().map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8));
            }
        }
        unsafe { CVPixelBufferUnlockBaseAddress(&buffer, CVPixelBufferLockFlags::ReadOnly) };
        if mask.len() != w * h {
            return Err(AppError::invalid("Vision returned an empty mask"));
        }
        Ok((w, h, mask))
    })
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    /// Runs Vision on a real photo (none is kept in the repo):
    ///   BG_TEST_IMAGE=/path/to/photo.jpg cargo test cutout -- --ignored --nocapture
    #[test]
    #[ignore]
    fn vision_cuts_out_a_photo_subject() {
        let path = std::env::var("BG_TEST_IMAGE").expect("set BG_TEST_IMAGE to a photo with a clear subject");
        let bytes = std::fs::read(&path).unwrap();
        let t = std::time::Instant::now();
        let (w, h, mask) = super::subject_mask(&bytes).unwrap();
        let kept = mask.iter().filter(|&&v| v >= 128).count() as f64 / mask.len() as f64;
        let soft = mask.iter().filter(|&&v| v > 0 && v < 255).count();
        println!("{path}: {w}x{h} mask in {:?}, subject {:.1}% of the image, {soft} soft edge pixels", t.elapsed(), kept * 100.0);
        assert_eq!(mask.len(), w * h);
        assert!(kept > 0.05 && kept < 0.95, "expected a subject smaller than the whole photo");
    }
}
