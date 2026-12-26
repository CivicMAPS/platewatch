package au.com.civicmaps.platewatch;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Process;
import android.os.SystemClock;
import android.util.Base64;
import java.io.BufferedReader;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.FileChannel;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.tensorflow.lite.Interpreter;

/**
 * Runs the logo reader's two models (assets/logo) with LiteRT, on one background thread so that
 * plate reading comes first. Loaded at the first read; nothing here runs while the reader is off.
 */
final class LogoModels {
    interface Done { void read(LogoReader.Read read, long ms); }
    interface Failed { void failed(String why); }

    private final Context context;
    private final List<Interpreter> open = new ArrayList<>();
    private LogoReader reader;
    private final ExecutorService worker = Executors.newSingleThreadExecutor(work -> new Thread(() -> {
        Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND);
        work.run();
    },"logo-reader"));

    LogoModels(Context context) { this.context = context; }

    void read(String jpegBase64, Done done, Failed failed) {
        worker.execute(() -> {
            LogoReader.Read read;
            long t0 = SystemClock.elapsedRealtime();
            try {
                byte[] bytes = Base64.decode(jpegBase64,Base64.DEFAULT);
                Bitmap b = BitmapFactory.decodeByteArray(bytes,0,bytes.length);
                if (b==null) throw new IOException("no picture");
                int w = b.getWidth(), h = b.getHeight();
                int[] argb = new int[w*h];
                b.getPixels(argb,0,w,0,0,w,h);
                b.recycle();
                if (reader==null) reader = load();
                read = reader.read(argb,w,h);
            } catch (Exception|LinkageError|OutOfMemoryError e) {
                // LinkageError: no LiteRT library for this processor (an emulator).
                failed.failed(e.getClass().getSimpleName()+" "+e.getMessage());
                return;
            }
            done.read(read,SystemClock.elapsedRealtime()-t0);
        });
    }

    void close() {
        worker.execute(this::unload);
        worker.shutdown();
    }

    private void unload() {
        for (Interpreter i:open) i.close();
        open.clear();
        reader = null;
    }

    private LogoReader load() throws IOException {
        unload();
        List<String> makes = new ArrayList<>();
        try (BufferedReader in = new BufferedReader(new InputStreamReader(context.getAssets().open("logo/makes.txt"),"UTF-8"))) {
            for (String line = in.readLine(); line!=null; line = in.readLine()) if (!line.isEmpty()) makes.add(line);
        }
        return new LogoReader(model("logo/finder.tflite"),model("logo/namer.tflite"),makes.toArray(new String[0]));
    }

    private LogoReader.Model model(String asset) throws IOException {
        ByteBuffer file;
        try (AssetFileDescriptor fd = context.getAssets().openFd(asset); FileInputStream in = new FileInputStream(fd.getFileDescriptor())) {
            file = in.getChannel().map(FileChannel.MapMode.READ_ONLY,fd.getStartOffset(),fd.getDeclaredLength());
        }
        Interpreter model = new Interpreter(file,new Interpreter.Options().setNumThreads(1));
        open.add(model);
        ByteBuffer in = floats(model.getInputTensor(0).numElements()), out = floats(model.getOutputTensor(0).numElements());
        float[] answer = new float[out.capacity()/4];
        return pixels -> {
            in.rewind(); in.asFloatBuffer().put(pixels);
            out.rewind();
            model.run(in,out);
            out.rewind(); out.asFloatBuffer().get(answer);
            return answer;
        };
    }

    private static ByteBuffer floats(int n) { return ByteBuffer.allocateDirect(n*4).order(ByteOrder.nativeOrder()); }
}
