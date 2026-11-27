<template>
    <section class="camera-monitor">
        <div class="monitor-head">
            <div>
                <strong>📷 Giám sát bài kiểm tra</strong>
                <p>Nhận diện khuôn mặt và điện thoại ngay trên thiết bị, không lưu video.</p>
            </div>
            <span :class="['state', active ? 'running' : 'stopped']">
                {{ active ? 'Đang giám sát' : (props.examInProgress ? 'Camera đang tắt' : 'Chưa bật') }}
            </span>
        </div>

        <div class="camera-frame">
            <video ref="videoRef" autoplay muted playsinline></video>
            <div v-if="debugEnabled" class="debug-box-layer" aria-hidden="true">
                <span v-for="(box, index) in debugDetections" :key="index" class="debug-box" :style="box.style"></span>
            </div>
            <div v-if="debugEnabled" class="debug-panel">
                AI test · {{ debugStatus }}<br>
                Inference: {{ debugDetectionMs.toFixed(1) }} ms (avg {{ debugInferenceEmaMs.toFixed(1) }} ms)<br>
                Cadence: {{ debugActualCadenceMs.toFixed(0) }}/{{ debugCadenceMs.toFixed(0) }} ms actual/target · late: {{ debugLoopLagMs.toFixed(1) }} ms<br>
                Detector duty proxy: {{ debugDutyPercent.toFixed(0) }}% · Frame: {{ debugFrameTime.toFixed(3) }} s<br>
                {{ debugDetections.map(box => `${box.label} ${box.score.toFixed(2)}`).join(' · ') || 'Không có detection' }}
            </div>
            <div v-if="!active" class="camera-placeholder">Camera chưa hoạt động</div>
            <span v-if="active" class="face-count">👤 {{ faceCount }} khuôn mặt</span>
            <span v-if="active && phoneDetected" class="phone-label">📱 Có điện thoại</span>
        </div>

        <div class="monitor-info">
            <div><span>Camera</span><strong :class="active ? 'good' : 'bad'">{{ active ? 'Đang bật' : (props.examInProgress ? 'Đang tắt' : 'Chưa bật')
            }}</strong></div>
            <div><span>Số khuôn mặt</span><strong>{{ active ? faceCount : '—' }}</strong></div>
            <div><span>Điện thoại</span><strong :class="phoneDetected ? 'bad' : 'good'">{{ active ? (phoneDetected ?
                'Phát hiện' : 'Không phát hiện') : '—' }}</strong></div>
        </div>

        <div v-if="warning" class="warning" role="alert">⚠ {{ warning }}</div>
        <div v-if="error" class="error" role="alert">{{ error }}</div>
        <p v-if="active && !warning && !error" class="ok">
            {{ faceCount === 1 && !phoneDetected ? '✓ Giám sát bình thường' : 'Đang kiểm tra hình ảnh camera...' }}
        </p>

        <div class="actions">
            <button v-if="!active" type="button" :disabled="starting" @click="startCamera">
                {{ starting ? 'Đang khởi tạo AI...' : (props.examInProgress ? 'Bật lại camera' : 'Bật camera và bắt đầu giám sát') }}
            </button>
            <button v-else type="button" class="stop" @click="stopCameraManually">Tắt camera</button>
        </div>
        <small>
            Camera chỉ bật khi bạn cấp quyền. Không có khuôn mặt liên tục: cảnh báo mỗi 5 giây;
            điện thoại được xác nhận qua nhiều khung hình: cảnh báo một lần mỗi đợt.
            AI có thể nhận nhầm, cần được giảng viên xem xét.
        </small>
    </section>
</template>

<script setup>
import { ref, onBeforeUnmount } from 'vue'
import { FaceDetector, ObjectDetector, FilesetResolver } from '@mediapipe/tasks-vision'
import {
    calculatePhoneDetectionSchedule,
    createPhoneDetectionConfirmation,
    isNewVideoFrame,
    isSameVideoFrame,
} from '../../../services/phoneDetectionConfirmation'

const emit = defineEmits([
  "warning",
  "camera-starting",
  "camera-state",
  "normal",
  "stream-ready",
  "stream-stopped"
])
const props = defineProps({
  examInProgress: { type: Boolean, default: false },
})
const videoRef = ref(null)
const active = ref(false)
const starting = ref(false)
const faceCount = ref(0)
const phoneDetected = ref(false)
const warning = ref('')
const error = ref('')
const debugEnabled = import.meta.env.DEV && typeof window !== 'undefined'
    && ['localhost', '127.0.0.1'].includes(window.location.hostname)
    && new URLSearchParams(window.location.search).get('aiDebug') === '1'
const debugDetections = ref([])
const debugStatus = ref('chưa chạy')
const debugDetectionMs = ref(0)
const debugInferenceEmaMs = ref(0)
const debugCadenceMs = ref(200)
const debugActualCadenceMs = ref(0)
const debugLoopLagMs = ref(0)
const debugDutyPercent = ref(0)
const debugFrameTime = ref(0)

const FACE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite'
const OBJECT_MODEL_URL = 'https://storage.googleapis.com/mediapipe-tasks/object_detector/efficientdet_lite0_uint8.tflite'
const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm'

const CHECK_INTERVAL_MS = 500
const NO_FACE_WARNING_MS = 5000
const MANY_FACES_WARNING_MS = 3000
// Confidence remains at the model's existing 0.5 threshold; temporal confirmation
// prevents one noisy frame from becoming a persisted violation.

// Phone inference is scheduled independently of the unchanged 500ms face loop.
const PHONE_DETECT_INTERVAL_MS = 200
const PHONE_DETECT_RETRY_MS = 50
const PHONE_RESET_MS = 2000
const phoneConfirmation = createPhoneDetectionConfirmation({
    requiredHits: 2,
    historySize: 3,
    windowMs: 600,
    minimumSpanMs: 1,
    maximumGapMs: 600,
    resetAfterMs: PHONE_RESET_MS,
})

let faceDetector = null
let objectDetector = null
let stream = null
let streamAnnounced = false
let timer = null
let phoneTimer = null
let generation = 0
let destroyed = false
let busy = false
let previousVideoTime = -1
let previousPhoneVideoTime = -1
let phoneInferenceEmaMs = 0
let phoneTargetIntervalMs = PHONE_DETECT_INTERVAL_MS
let previousPhoneDetectionAt = null
let phoneActualCadenceMs = 0
let phoneScheduleExpectedAt = null
let phoneLoopLagMs = 0
let phoneDetectionFailed = false

let absenceSince = null
let absenceWarnings = 0
let multipleSince = null
let multipleWarningSent = false
let phoneWarningSent = false
let phoneMissingSince = null
let mostRecentWarning = ''
let lastPhoneConfirmationAt = null
let lastEvidenceFrameCapturedAt = null
const evidenceCapturedFor = new Set()

function emitWarning(type, message) {
    mostRecentWarning = message
    warning.value = message
    const evidence = type === 'camera_ngat' || evidenceCapturedFor.has(type)
        ? null
        : captureEvidenceForEpisode(type)
    if (debugEnabled && type === 'phat_hien_dien_thoai') {
        console.debug('[AI test] phone warning timing', {
            firstPositiveToFrameCaptureMs: lastPhoneConfirmationAt === null || lastEvidenceFrameCapturedAt === null
                ? null
                : Math.max(0, lastEvidenceFrameCapturedAt - lastPhoneConfirmationAt),
            frameEncodePending: true,
        })
    }
    emit('warning', {
        type,
        message,
        at: new Date().toISOString(),
        timestamp: new Date().toISOString(),
        evidence,
    })
}

function captureEvidenceForEpisode(type) {
    evidenceCapturedFor.add(type)
    lastEvidenceFrameCapturedAt = null
    return captureEvidenceFrame()
}

function captureEvidenceFrame() {
    const video = videoRef.value
    if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) {
        return Promise.resolve(null)
    }

    const scale = Math.min(1, 640 / video.videoWidth, 480 / video.videoHeight)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) return Promise.resolve(null)

    try {
        // Draw synchronously at warning time so the encoded image matches the AI-confirmed frame.
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        lastEvidenceFrameCapturedAt = performance.now()
    } catch {
        return Promise.resolve(null)
    }
    return new Promise(resolve => {
        const qualities = [0.72, 0.55, 0.4]
        const encode = index => canvas.toBlob(blob => {
            if (!blob || blob.size > 512 * 1024) {
                if (index + 1 < qualities.length) return encode(index + 1)
                return resolve(null)
            }
            resolve(blob)
        }, 'image/jpeg', qualities[index])
        encode(0)
    })
}

function updateWarningText() {
    if (faceCount.value === 0 && absenceWarnings > 0) {
        warning.value = 'Không phát hiện khuôn mặt trong camera.'
    } else if (faceCount.value >= 2 && multipleWarningSent) {
        warning.value = 'Phát hiện nhiều khuôn mặt trong camera.'
    } else if (phoneDetected.value && phoneWarningSent) {
        warning.value = 'Phát hiện điện thoại trong camera.'
    } else {
        if (warning.value) emit('normal', { at: new Date().toISOString() })
        evidenceCapturedFor.clear()
        warning.value = ''
    }
}

function processFaces(count, now) {
    faceCount.value = count

    if (count === 0) {
        multipleSince = null
        multipleWarningSent = false
        if (absenceSince === null) absenceSince = now

        // Mốc 5 giây, 10 giây, 15 giây... kể từ khi liên tục không có mặt.
        const shouldHaveWarned = Math.floor((now - absenceSince) / NO_FACE_WARNING_MS)
        if (shouldHaveWarned > absenceWarnings) {
            absenceWarnings = shouldHaveWarned
            emitWarning('khong_co_khuon_mat', 'Không phát hiện khuôn mặt liên tục 5 giây.')
        }
    } else if (count >= 2) {
        absenceSince = null
        absenceWarnings = 0
        if (multipleSince === null) multipleSince = now
        if (!multipleWarningSent && now - multipleSince >= MANY_FACES_WARNING_MS) {
            multipleWarningSent = true
            emitWarning('nhieu_khuon_mat', `Phát hiện ${count} khuôn mặt liên tục 3 giây.`)
        }
    } else {
        absenceSince = null
        absenceWarnings = 0
        multipleSince = null
        multipleWarningSent = false
    }
    updateWarningText()
}


function processPhone(hasPhone, now, episodeEnded = false) {
    phoneDetected.value = hasPhone

    if (hasPhone) {
        // Điện thoại đã xuất hiện trở lại
        phoneMissingSince = null

        // This function receives a temporally confirmed state, not a raw frame.
        if (!phoneWarningSent) {
            phoneWarningSent = true

            emitWarning(
                'phat_hien_dien_thoai',
                'Phát hiện điện thoại trong camera!'
            )

            console.warn(
                'CẢNH BÁO: Phát hiện điện thoại!'
            )
        }
    } else {
        if (phoneMissingSince === null) {
            phoneMissingSince = now
        }

        // The confirmation service reports the episode end after a sustained
        // absence. Keep this fallback timer in sync for detector-idle periods.
        if (
            episodeEnded || now - phoneMissingSince >= PHONE_RESET_MS
        ) {
            phoneWarningSent = false
            lastPhoneConfirmationAt = null
        }
    }

    updateWarningText()
}


function checkCamera() {
    if (!active.value || busy || !faceDetector || !objectDetector) return
    const video = videoRef.value
    if (!stream?.getVideoTracks().some(track => track.readyState === 'live')) {
        disconnectCamera()
        return
    }
    if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
    if (video.currentTime === previousVideoTime) return

    busy = true
    try {
        previousVideoTime = video.currentTime
        const now = performance.now()
        const faces = faceDetector.detectForVideo(video, now)
        processFaces(faces.detections?.length ?? 0, now)
    } catch (err) {
        console.error('Lỗi phân tích hình ảnh:', err)
        error.value = 'Không thể phân tích camera. Vui lòng bật lại camera.'
        disconnectCamera()
    } finally {
        busy = false
    }
}

function schedulePhoneDetection(delayMs, expectedGeneration = generation) {
    if (phoneTimer !== null) window.clearTimeout(phoneTimer)
    const delay = Math.max(0, delayMs)
    phoneScheduleExpectedAt = performance.now() + delay
    phoneTimer = window.setTimeout(() => {
        phoneTimer = null
        const startedAt = performance.now()
        phoneLoopLagMs = Math.max(0, startedAt - phoneScheduleExpectedAt)
        if (debugEnabled) debugLoopLagMs.value = phoneLoopLagMs
        checkPhone(expectedGeneration)
    }, delay)
}

function checkPhone(expectedGeneration) {
    if (expectedGeneration !== generation || !active.value || destroyed || !objectDetector || phoneDetectionFailed) return
    if (busy) {
        schedulePhoneDetection(PHONE_DETECT_RETRY_MS, expectedGeneration)
        return
    }

    const video = videoRef.value
    if (!stream?.getVideoTracks().some(track => track.readyState === 'live')) {
        disconnectCamera()
        return
    }
    if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight) {
        schedulePhoneDetection(PHONE_DETECT_RETRY_MS, expectedGeneration)
        return
    }

    const frameTime = video.currentTime
    if (!isNewVideoFrame(frameTime, previousPhoneVideoTime)) {
        // Do not count a repeated source frame as another independent vote.
        schedulePhoneDetection(PHONE_DETECT_RETRY_MS, expectedGeneration)
        return
    }

    busy = true
    previousPhoneVideoTime = frameTime
    const detectionAt = performance.now()
    if (previousPhoneDetectionAt !== null) phoneActualCadenceMs = detectionAt - previousPhoneDetectionAt
    previousPhoneDetectionAt = detectionAt
    let inferenceMs = 0
    let schedule = null
    try {
        const objects = objectDetector.detectForVideo(video, detectionAt)
        const completedAt = performance.now()
        inferenceMs = Math.max(0, completedAt - detectionAt)
        phoneInferenceEmaMs = phoneInferenceEmaMs === 0
            ? inferenceMs
            : phoneInferenceEmaMs * 0.75 + inferenceMs * 0.25
        schedule = calculatePhoneDetectionSchedule(Math.max(phoneInferenceEmaMs, inferenceMs))
        phoneTargetIntervalMs = schedule.targetIntervalMs
        // Cadence is measured from detection start to next start: inference
        // itself consumes part of the interval, so wait only for the remainder.
        schedule.delayAfterInferenceMs = Math.max(0, schedule.effectiveIntervalMs - inferenceMs)

        const sameFrame = isSameVideoFrame(frameTime, video.currentTime)
        const detections = (objects.detections || []).map(detection => {
            const category = (detection.categories || []).find(item =>
                ['cell phone', 'mobile phone'].includes(String(item.categoryName || '').toLowerCase())
            )
            const box = detection.boundingBox
            return category && box ? {
                label: category.categoryName,
                score: category.score ?? 0,
                style: {
                    left: `${(box.originX / video.videoWidth) * 100}%`,
                    top: `${(box.originY / video.videoHeight) * 100}%`,
                    width: `${(box.width / video.videoWidth) * 100}%`,
                    height: `${(box.height / video.videoHeight) * 100}%`,
                },
            } : null
        }).filter(Boolean)
        const hasPhone = detections.some(detection => detection.score >= 0.5)

        if (debugEnabled) {
            debugDetections.value = detections
            debugDetectionMs.value = inferenceMs
            debugInferenceEmaMs.value = phoneInferenceEmaMs
            debugCadenceMs.value = phoneTargetIntervalMs
            debugActualCadenceMs.value = phoneActualCadenceMs
            debugDutyPercent.value = (inferenceMs / Math.max(1, phoneActualCadenceMs || phoneTargetIntervalMs)) * 100
            debugFrameTime.value = frameTime
            debugStatus.value = sameFrame
                ? (schedule.exceedsTargetWindow ? 'frame mới · vượt mục tiêu 600ms' : 'frame mới')
                : 'bỏ kết quả frame cũ'
        }

        // Only fresh source frames can vote; confidence threshold remains 0.5.
        if (sameFrame) {
            const confirmation = phoneConfirmation.observe(hasPhone, detectionAt)
            if (confirmation.newlyConfirmed) lastPhoneConfirmationAt = confirmation.firstPositiveAt
            processPhone(confirmation.confirmed, completedAt, confirmation.episodeEnded)
        }
    } catch (err) {
        phoneDetectionFailed = true
        console.error('Lỗi phát hiện điện thoại:', err)
        error.value = 'Không thể phân tích điện thoại trong camera.'
    } finally {
        busy = false
        schedule ||= calculatePhoneDetectionSchedule(inferenceMs || phoneInferenceEmaMs)
        if (!phoneDetectionFailed) schedulePhoneDetection(schedule.delayAfterInferenceMs, expectedGeneration)
    }
}


async function startCamera() {
    if (starting.value || active.value || destroyed) return

    const current = ++generation

    starting.value = true
    error.value = ''
    warning.value = ''
    emit('camera-starting')

    resetDetection()

    try {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error(
                'Camera yêu cầu localhost hoặc HTTPS và trình duyệt có hỗ trợ.'
            )
        }

        // 1. Mở webcam của Sinh viên
        const media = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: 'user',
                width: { ideal: 640 },
                height: { ideal: 480 },
            },
            audio: false,
        })

        if (current !== generation || destroyed) {
            media.getTracks().forEach(track => track.stop())
            return
        }

        // 2. Lưu luồng webcam để AI và WebRTC cùng sử dụng
        stream = media

        const video = videoRef.value

        if (!video) {
            throw new Error('Không tìm thấy phần tử video.')
        }

        video.srcObject = media
        await video.play()

        if (current !== generation || destroyed) return

        // Start video transport once the browser stream is usable. MediaPipe
        // setup and alerts remain independent; cameraReady is emitted later.
        streamAnnounced = true
        emit('stream-ready', media)

        // 3. Tải MediaPipe
        const vision = await FilesetResolver.forVisionTasks(WASM_URL)

        if (current !== generation || destroyed) return

        // 4. Khởi tạo AI phát hiện khuôn mặt
        const newFace = await FaceDetector.createFromOptions(
            vision,
            {
                baseOptions: {
                    modelAssetPath: FACE_MODEL_URL,
                    delegate: 'CPU',
                },
                runningMode: 'VIDEO',
                minDetectionConfidence: 0.5,
            }
        )

        if (current !== generation || destroyed) {
            newFace.close()
            return
        }

        faceDetector = newFace

        // 5. Khởi tạo AI phát hiện điện thoại
        const newObject = await ObjectDetector.createFromOptions(
            vision,
            {
                baseOptions: {
                    modelAssetPath: OBJECT_MODEL_URL,
                    delegate: 'CPU',
                },
                runningMode: 'VIDEO',
                scoreThreshold: 0.5,
                categoryAllowlist: ['cell phone'],
            }
        )

        if (current !== generation || destroyed) {
            newObject.close()
            return
        }

        objectDetector = newObject

        // 6. Đánh dấu camera đã sẵn sàng
        active.value = true

        emit('camera-state', true)

        // 7. Theo dõi khi camera bị ngắt
        for (const track of media.getVideoTracks()) {
            track.addEventListener(
                'ended',
                () => {
                    if (current === generation) {
                        disconnectCamera()
                    }
                },
                { once: true }
            )
        }

        // 9. Bắt đầu AI giám sát
        timer = window.setInterval(
            checkCamera,
            CHECK_INTERVAL_MS
        )

        checkCamera()
        phoneDetectionFailed = false
        schedulePhoneDetection(0, current)

    } catch (err) {
        console.error('Không thể bật camera:', err)

        if (!destroyed) {
            error.value =
                err?.name === 'NotAllowedError'
                    ? 'Bạn chưa cấp quyền camera. Hãy cho phép camera trong trình duyệt.'
                    : (
                        err?.message ||
                        'Không thể bật camera hoặc tải mô hình AI.'
                    )
        }

        stopCamera(true)

    } finally {
        if (current === generation) {
            starting.value = false
        }
    }
}


function resetDetection() {
    faceCount.value = 0
    phoneDetected.value = false
    previousVideoTime = -1
    previousPhoneVideoTime = -1
    phoneInferenceEmaMs = 0
    phoneTargetIntervalMs = PHONE_DETECT_INTERVAL_MS
    previousPhoneDetectionAt = null
    phoneActualCadenceMs = 0
    phoneLoopLagMs = 0
    absenceSince = null
    absenceWarnings = 0
    multipleSince = null
    multipleWarningSent = false
    phoneWarningSent = false
    phoneMissingSince = null
    mostRecentWarning = ''
    lastPhoneConfirmationAt = null
    lastEvidenceFrameCapturedAt = null
    phoneConfirmation.reset()
    phoneDetectionFailed = false
    debugDetections.value = []
    debugStatus.value = 'chưa chạy'
    debugDetectionMs.value = 0
    debugInferenceEmaMs.value = 0
    debugCadenceMs.value = PHONE_DETECT_INTERVAL_MS
    debugActualCadenceMs.value = 0
    debugLoopLagMs.value = 0
    debugDutyPercent.value = 0
    debugFrameTime.value = 0
}

function disconnectCamera() {
    if (!active.value) return
    emitWarning('camera_ngat', 'Camera đã bị ngắt trong thời gian làm bài.')
    stopCamera(true)
}

function stopCameraManually() {
    if (active.value) emitWarning('camera_ngat', 'Sinh viên đã tắt camera trong bài kiểm tra.')
    stopCamera(true)
}


function stopCamera(keepMessage = false) {
    // 1. Hủy phiên xử lý camera hiện tại
    generation++

    // 2. Dừng vòng lặp AI
    if (timer !== null) {
        window.clearInterval(timer)
    }
    timer = null
    if (phoneTimer !== null) window.clearTimeout(phoneTimer)
    phoneTimer = null

    // 3. Cập nhật trạng thái camera
    const wasActive = active.value
    active.value = false

    if (wasActive) {
        emit('camera-state', false)
    }

    starting.value = false

    // 4. Thông báo cho component cha trước khi tắt webcam
    if (stream) {
        if (streamAnnounced) emit('stream-stopped')
        streamAnnounced = false

        // Dừng tất cả track webcam
        stream.getTracks().forEach(track => {
            track.stop()
        })

        stream = null
    }

    // 5. Ngắt hình ảnh khỏi phần tử video
    if (videoRef.value) {
        videoRef.value.srcObject = null
    }

    // 6. Giải phóng AI nhận diện khuôn mặt
    if (faceDetector) {
        faceDetector.close()
        faceDetector = null
    }

    // 7. Giải phóng AI nhận diện điện thoại
    if (objectDetector) {
        objectDetector.close()
        objectDetector = null
    }

    // 8. Đặt lại trạng thái nhận diện
    resetDetection()

    // 9. Xóa thông báo nếu không cần giữ lại
    if (!keepMessage) {
        warning.value = ''
        error.value = ''
    }
}


onBeforeUnmount(() => {
    destroyed = true
    stopCamera()
})
</script>

<style scoped>
.camera-monitor {
    background: #111;
    color: #fff;
    border: 1px solid #3b3b3b;
    border-radius: 16px;
    padding: 13px;
    width: 100%;
    font-family: var(--font-family-base);
    box-sizing: border-box
}

.monitor-head {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    align-items: flex-start;
    margin-bottom: 12px
}

.monitor-head strong {
    font-size: var(--font-size-sm)
}

.monitor-head p,
small {
    color: #a3aab7;
    font-size: var(--font-size-xs);
    line-height: 1.5
}

.monitor-head p {
    margin: 5px 0 0
}

.state {
    white-space: nowrap;
    font-size: var(--font-size-xs);
    border-radius: 20px;
    padding: 6px 8px
}

.running {
    background: #153b29;
    color: #86efac
}

.stopped {
    background: #36393e;
    color: #cbd5e1
}

.camera-frame {
    position: relative;
    background: #202327;
    border-radius: 12px;
    overflow: hidden;
    aspect-ratio: 4/3
}

.camera-frame video {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    transform: scaleX(-1)
}

.debug-box-layer {
    position: absolute;
    inset: 0;
    z-index: 2;
    pointer-events: none;
    transform: scaleX(-1);
}

.debug-box {
    position: absolute;
    border: 2px solid #fb923c;
    background: #fb923c18;
}

.debug-panel {
    position: absolute;
    z-index: 3;
    top: 8px;
    right: 8px;
    max-width: 75%;
    padding: 6px 8px;
    border-radius: 6px;
    background: #111e;
    color: #fff;
    font: 10px/1.45 monospace;
    pointer-events: none;
}

.camera-placeholder {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: #9ca3af;
    font-size: var(--font-size-xs)
}

.face-count,
.phone-label {
    position: absolute;
    left: 8px;
    background: #000b;
    padding: 5px 7px;
    border-radius: 7px;
    font-size: var(--font-size-xs)
}

.face-count {
    top: 8px
}

.phone-label {
    bottom: 8px;
    background: #7f1d1d
}

.monitor-info {
    display: grid;
    gap: 8px;
    padding: 12px 0
}

.monitor-info>div {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--font-size-xs)
}

.monitor-info span {
    color: #a3aab7
}

.good {
    color: #86efac
}

.bad {
    color: #fca5a5
}

.warning,
.error {
    padding: 10px;
    border-radius: 9px;
    margin: 8px 0;
    font-size: var(--font-size-xs);
    line-height: 1.5
}

.warning {
    background: #51301c;
    color: #fed7aa
}

.error {
    background: #4a2020;
    color: #fecaca
}

.ok {
    font-size: var(--font-size-xs);
    color: #86efac
}

.actions {
    margin: 10px 0
}

.actions button {
    width: 100%;
    background: #2563eb;
    color: #fff;
    border: 0;
    border-radius: 9px;
    padding: 11px;
    font-weight: var(--font-weight-bold);
    font-size: var(--font-size-xs);
    cursor: pointer
}

.actions button:disabled {
    opacity: .6
}

.actions .stop {
    background: #7f1d1d
}

small {
    display: block
}
</style>
