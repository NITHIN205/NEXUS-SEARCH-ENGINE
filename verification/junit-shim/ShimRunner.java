import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;

/** Runs @Test methods of the given classes reflectively. Exit code = number of failures. */
public class ShimRunner {
    public static void main(String[] args) throws Exception {
        int passed = 0, failed = 0;
        for (String name : args) {
            Class<?> cls = Class.forName(name);
            for (Method m : cls.getDeclaredMethods()) {
                if (!m.isAnnotationPresent(Test.class)) continue;
                var ctor = cls.getDeclaredConstructor();
                ctor.setAccessible(true);
                Object inst = ctor.newInstance();
                String label = cls.getSimpleName() + " > " + (m.isAnnotationPresent(DisplayName.class) ? m.getAnnotation(DisplayName.class).value() : m.getName());
                try {
                    for (Method b : cls.getDeclaredMethods()) {
                        if (b.isAnnotationPresent(BeforeEach.class)) { b.setAccessible(true); b.invoke(inst); }
                    }
                    m.setAccessible(true);
                    m.invoke(inst);
                    passed++;
                    System.out.println("  PASS  " + label);
                } catch (InvocationTargetException e) {
                    failed++;
                    System.out.println("  FAIL  " + label + "\n        " + e.getCause());
                }
            }
        }
        System.out.println("\nTests: " + (passed + failed) + ", passed: " + passed + ", failed: " + failed);
        System.exit(failed);
    }
}
