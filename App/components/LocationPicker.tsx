import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import MapView, { Polygon, type Details, type Region } from "react-native-maps";
import { Layers, MapPin } from "lucide-react-native";

import { Button, Copy } from "@/components/ui";
import { theme as t } from "@/design/theme";
import {
  initialRegion,
  roundPoint,
  type LatLng,
  type ZoneBounds,
} from "@/utils/geo";

type ZoneLike = { id: string; name: string; bounds?: ZoneBounds | null };

const corners = (b: ZoneBounds) => [
  { latitude: b.minLat, longitude: b.minLng },
  { latitude: b.minLat, longitude: b.maxLng },
  { latitude: b.maxLat, longitude: b.maxLng },
  { latitude: b.maxLat, longitude: b.minLng },
];

// Address point picker: the user pans the map under a fixed centre pin.
// Only a user gesture sets the point, so an untouched map never submits the
// default city centre. No device GPS is used (see docs/release/privacy-policy-draft.md).
// The point is chosen on the map only; coordinates are never typed or shown.
export function LocationPicker({
  value,
  zones,
  selectedZoneId,
  onChange,
}: {
  value: Partial<LatLng>;
  zones: ZoneLike[];
  selectedZoneId?: string;
  onChange: (point: Partial<LatLng>) => void;
}) {
  const selected = zones.find((z) => z.id === selectedZoneId) ?? null;
  const [region] = useState(() => initialRegion(value, selected?.bounds));
  // Apple Maps has little street detail in Ulaanbaatar; satellite imagery (with
  // labels: "hybrid") lets people recognise their own building.
  const [satellite, setSatellite] = useState(false);
  const touched = useRef(false);
  // Map centre right now (the pin tip), whether or not a gesture was detected
  const center = useRef<LatLng>({ lat: region.latitude, lng: region.longitude });

  const hasPoint =
    typeof value.lat === "number" && typeof value.lng === "number";

  const onRegionChangeComplete = (r: Region, details?: Details) => {
    center.current = { lat: r.latitude, lng: r.longitude };
    // Auto-commit only after a real user gesture. Apple Maps (iOS) may not
    // report touches to JS, so the "use this point" button below always works.
    if (!touched.current && !details?.isGesture) return;
    onChange(roundPoint(center.current));
  };
  const confirmCenter = () => onChange(roundPoint(center.current));

  return (
    <View style={{ gap: t.space[1] }}>
      <Copy variant="label">Хаягаа газрын зураг дээр тэмдэглэнэ үү</Copy>
      <Copy variant="caption" style={{ color: t.color.secondary }}>
        Газрын зургийг хөдөлгөж, улаан тэмдгийг байрныхаа дээр тааруулна.
      </Copy>
      <View
        style={styles.mapBox}
        onTouchStart={() => {
          touched.current = true;
        }}
      >
        <MapView
          style={StyleSheet.absoluteFill}
          initialRegion={region}
          mapType={satellite ? "hybrid" : "standard"}
          onRegionChangeComplete={onRegionChangeComplete}
          onPanDrag={() => {
            touched.current = true;
          }}
          rotateEnabled={false}
          pitchEnabled={false}
          toolbarEnabled={false}
          accessibilityLabel="Хаяг сонгох газрын зураг"
        >
          {zones.map((z) =>
            z.bounds ? (
              <Polygon
                key={z.id}
                coordinates={corners(z.bounds)}
                strokeWidth={2}
                strokeColor={
                  z.id === selectedZoneId ? t.color.brand : t.color.disabled
                }
                fillColor={
                  z.id === selectedZoneId
                    ? "rgba(17, 88, 159, 0.08)"
                    : "rgba(114, 131, 154, 0.05)"
                }
              />
            ) : null,
          )}
        </MapView>
        <View pointerEvents="none" style={styles.pin}>
          <MapPin size={40} color={t.color.error} fill={t.color.background} />
        </View>
        <Pressable
          onPress={() => setSatellite((s) => !s)}
          accessibilityRole="button"
          accessibilityLabel={
            satellite ? "Энгийн газрын зураг харуулах" : "Хиймэл дагуулын зураг харуулах"
          }
          hitSlop={8}
          style={({ pressed }) => [styles.layerToggle, pressed && { opacity: 0.8 }]}
        >
          <Layers size={18} color={t.color.brand} />
          <Copy variant="caption" style={{ color: t.color.text }}>
            {satellite ? "Газрын зураг" : "Хиймэл дагуул"}
          </Copy>
        </Pressable>
      </View>
      <Button
        title={hasPoint ? "Улаан тэмдгийн цэгээр шинэчлэх" : "Энэ цэгийг хаяг болгох"}
        onPress={confirmCenter}
      />
      <Copy variant="caption" style={{ color: t.color.secondary }}>
        {hasPoint
          ? "✓ Байршил газрын зураг дээр тэмдэглэгдлээ. Өөрчлөх бол тэмдгийг шилжүүлээд дээрх товчийг дарна уу."
          : "Цэг сонгоогүй байна: улаан тэмдгийг байрандаа тааруулаад дээрх товчийг дарна уу."}
      </Copy>
    </View>
  );
}

const PIN = 40;
const styles = StyleSheet.create({
  mapBox: {
    height: 280,
    borderRadius: t.radius.card,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: t.color.border,
    backgroundColor: t.color.muted,
  },
  // The pin's tip (bottom centre) marks the map centre
  pin: {
    position: "absolute",
    left: "50%",
    top: "50%",
    marginLeft: -PIN / 2,
    marginTop: -PIN,
  },
  layerToggle: {
    position: "absolute",
    top: t.space[1],
    right: t.space[1],
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: t.space[0],
    paddingHorizontal: t.space[2],
    borderRadius: t.radius.round,
    backgroundColor: t.color.background,
    borderWidth: 1,
    borderColor: t.color.border,
  },
});
