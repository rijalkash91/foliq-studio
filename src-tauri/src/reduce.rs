//! Small copies of photographs, for thumbnails only.
//!
//! A photograph of 24 megapixels takes about 100 MB once it is decoded, so a
//! panel full of originals fills the memory. macOS decodes a JPEG directly at a
//! smaller size, upright and with its own color profile. The original is only
//! read; what is printed or exported never comes from here.

use objc2::{
    rc::{autoreleasepool, Retained},
    runtime::AnyObject,
};
use objc2_foundation::{NSData, NSDictionary, NSMutableData, NSNumber, NSString};
use std::{
    ffi::c_void,
    ptr::{null, NonNull},
};

type Ref = *const c_void;

#[link(name = "ImageIO", kind = "framework")]
#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    static kCGImageSourceCreateThumbnailFromImageAlways: &'static NSString;
    static kCGImageSourceCreateThumbnailWithTransform: &'static NSString;
    static kCGImageSourceThumbnailMaxPixelSize: &'static NSString;
    static kCGImageDestinationLossyCompressionQuality: &'static NSString;
    fn CGImageSourceCreateWithData(data: &NSData, options: Ref) -> Ref;
    fn CGImageSourceCreateThumbnailAtIndex(
        source: Ref,
        index: usize,
        options: &NSDictionary<NSString, AnyObject>,
    ) -> Ref;
    fn CGImageDestinationCreateWithData(
        data: &NSMutableData,
        kind: &NSString,
        count: usize,
        options: Ref,
    ) -> Ref;
    fn CGImageDestinationAddImage(
        destination: Ref,
        image: Ref,
        properties: &NSDictionary<NSString, AnyObject>,
    );
    fn CGImageDestinationFinalize(destination: Ref) -> bool;
    fn CFRelease(object: Ref);
}

/// Released when it goes out of scope.
struct Owned(NonNull<c_void>);
impl Owned {
    fn new(object: Ref) -> Option<Self> {
        NonNull::new(object.cast_mut()).map(Self)
    }
    fn get(&self) -> Ref {
        self.0.as_ptr()
    }
}
impl Drop for Owned {
    fn drop(&mut self) {
        // SAFETY: only made from what a Create function returned, once.
        unsafe { CFRelease(self.get()) }
    }
}

fn number(value: Retained<NSNumber>) -> Retained<AnyObject> {
    value.into()
}

/// A JPEG whose longer side has at most `longest` pixels, or `None` when macOS
/// cannot read the photograph. The original is then shown instead.
pub fn reduce(photograph: &[u8], longest: u32) -> Option<Vec<u8>> {
    autoreleasepool(|_| {
        let data = NSData::with_bytes(photograph);
        let reduced = NSMutableData::new();
        // SAFETY: the signatures are those of ImageIO; NSData, NSDictionary and
        // NSString may be passed as their Core Foundation counterparts, and all
        // of them live longer than the calls.
        unsafe {
            let options = NSDictionary::from_retained_objects(
                &[
                    kCGImageSourceCreateThumbnailFromImageAlways,
                    kCGImageSourceCreateThumbnailWithTransform,
                    kCGImageSourceThumbnailMaxPixelSize,
                ],
                &[
                    number(NSNumber::new_bool(true)),
                    number(NSNumber::new_bool(true)),
                    number(NSNumber::new_u32(longest)),
                ],
            );
            let source = Owned::new(CGImageSourceCreateWithData(&data, null()))?;
            let image = Owned::new(CGImageSourceCreateThumbnailAtIndex(
                source.get(),
                0,
                &options,
            ))?;
            let kind = NSString::from_str("public.jpeg");
            let target = Owned::new(CGImageDestinationCreateWithData(
                &reduced,
                &kind,
                1,
                null(),
            ))?;
            let quality = NSDictionary::from_retained_objects(
                &[kCGImageDestinationLossyCompressionQuality],
                &[number(NSNumber::new_f64(0.82))],
            );
            CGImageDestinationAddImage(target.get(), image.get(), &quality);
            if !CGImageDestinationFinalize(target.get()) {
                return None;
            }
        }
        Some(reduced.to_vec())
    })
}
