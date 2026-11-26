import { StyleSheet, Text, View, type ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { TOKENS } from "../theme/tokens";

export interface IconProps {
  size?: number;
  color?: ColorValue;
}

/**
 * Classic 2006-2017 Wattpad action-bar logo mark: scalloped rounded outer
 * contour + solid inverted Handel-Gothic-"m" ('w') inner glyph.
 */
export function WattpadLogoMark({
  size = 28,
  color = TOKENS.colors.textOnOrange,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" fill="none">
      <Path
        d="M20 8 C29 8 34 8.5 37 10.5 C40 8 45 8 50 8 C55 8 60 8 63 10.5 C66 8.5 71 8 80 8 C89 8 96 14 96 24 L96 75 C96 84 89 91 80 91 L36 91 C17 91 4 78 4 58 L4 24 C4 14 11 8 20 8 Z"
        fill="none"
        stroke={color}
        strokeWidth={5.2}
        strokeLinejoin="round"
      />
      <Path
        d="M18 23 H30.5 V55.5 C30.5 63 34.5 66.5 41 66.5 H43.5 V23 H56.5 V66.5 H69.5 V23 H82 V76.5 H36 C24 76.5 18 68 18 54 Z"
        fill={color}
      />
    </Svg>
  );
}

/** Authentic 2017 Wattpad bottom-nav Home icon (from `ic_nav_home.xml`). */
export function NavHomeIcon({
  size = 24,
  color = TOKENS.colors.textTabInactive,
}: IconProps) {
  const height = Math.round((size * 22) / 24);
  return (
    <Svg width={size} height={height} viewBox="0 0 24 22" fill="none">
      <Path
        d="M21.023,10.473C21.023,12.812 21.023,17.316 21.023,19.938C21.023,20.368 21.023,21.227 21.023,21.227C21.023,21.632 20.698,21.964 20.301,21.964L14.734,21.964C14.337,21.964 14.012,21.632 14.012,21.227L14.012,14.81C14.012,14.383 13.726,13.994 13.317,13.994L10.737,13.989C10.34,13.977 10.014,14.299 10.014,14.704L10.014,21.223C10.014,21.628 9.689,21.96 9.292,21.96L3.725,21.964C3.328,21.964 3.003,21.632 3.003,21.227L3.003,12.07L0.524,12.07C-0.034,12.07 -0.165,11.749 0.221,11.363L11.293,0.291C11.683,-0.099 12.321,-0.095 12.707,0.291L23.779,11.363C24.169,11.753 24.031,12.07 23.476,12.07L21.023,12.07Z"
        fill={color}
      />
    </Svg>
  );
}

/** Authentic 2017 Wattpad bottom-nav Library icon (`/| |`, from `ic_nav_library.xml`). */
export function NavLibraryIcon({
  size = 22,
  color = TOKENS.colors.textTabInactive,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 22 22" fill="none">
      <Path
        d="M18,21L18,1C18,0.5 18.4,0 19,0L21,0C21.5,0 22,0.5 22,1L22,21C22,21.5 21.5,22 21,22L19,22C18.4,22 18,21.5 18,21Z"
        fill={color}
      />
      <Path
        d="M12,21L12,1C12,0.5 12.4,0 13,0L15,0C15.6,0 16,0.5 16,1L16,21C16,21.5 15.6,22 15,22L13,22C12.4,22 12,21.5 12,21Z"
        fill={color}
      />
      <Path
        d="M0,19.9L6.1,0.8C6.3,0.3 6.9,0 7.4,0.2L9.3,0.8C9.8,1 10.1,1.6 9.9,2.1L3.9,21.2C3.7,21.7 3.1,22 2.6,21.8L0.7,21.2C0.2,21 -0.1,20.4 0,19.9Z"
        fill={color}
      />
    </Svg>
  );
}

/** Authentic 2017 Wattpad search magnifier icon (from `ic_search.xml`). */
export function NavSearchIcon({
  size = 21,
  color = TOKENS.colors.textTabInactive,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <Path
        d="M19.634,17.866L14.682,12.908C15.664,11.565 16.249,9.915 16.249,8.125C16.249,3.638 12.612,0 8.124,0C3.638,0 0,3.638 0,8.125C0,12.612 3.638,16.25 8.124,16.25C9.919,16.25 11.571,15.662 12.916,14.676L17.866,19.634C18.354,20.122 19.145,20.122 19.633,19.634C20.122,19.146 20.122,18.354 19.634,17.866L19.634,17.866ZM2.5,8.125C2.5,5.018 5.018,2.5 8.124,2.5C11.231,2.5 13.749,5.018 13.749,8.125C13.749,11.232 11.231,13.75 8.124,13.75C5.018,13.75 2.5,11.232 2.5,8.125L2.5,8.125Z"
        fill={color}
      />
    </Svg>
  );
}

/** Authentic 2017 Wattpad bottom-nav Updates/Notifications speech bubble (from `ic_nav_notifications.xml`). */
export function NavUpdatesIcon({
  size = 24,
  color = TOKENS.colors.textTabInactive,
}: IconProps) {
  const height = Math.round((size * 22) / 24);
  return (
    <Svg width={size} height={height} viewBox="0 0 24 22" fill="none">
      <Path
        d="M22.5,0L1.5,0C0.7,0 0,0.7 0,1.5L0,16.5C0,17.3 0.7,18 1.5,18L6,18L6,21C6,21.6 6.4,22 7,22C7.2,22 7.4,21.9 7.5,21.9L14,18L22.5,18C23.3,18 24,17.3 24,16.5L24,1.5C24,0.7 23.3,0 22.5,0ZM5,12.5C4.2,12.5 3.5,11.8 3.5,11C3.5,10.2 4.2,9.5 5,9.5C5.8,9.5 6.5,10.2 6.5,11C6.5,11.8 5.8,12.5 5,12.5ZM5,8.5C4.2,8.5 3.5,7.8 3.5,7C3.5,6.2 4.2,5.5 5,5.5C5.8,5.5 6.5,6.2 6.5,7C6.5,7.8 5.8,8.5 5,8.5ZM20,11.5C20,11.8 19.8,12 19.5,12L8.5,12C8.2,12 8,11.8 8,11.5L8,10.5C8,10.2 8.2,10 8.5,10L19.5,10C19.8,10 20,10.2 20,10.5L20,11.5ZM20,7.5C20,7.8 19.8,8 19.5,8L8.5,8C8.2,8 8,7.8 8,7.5L8,6.5C8,6.2 8.2,6 8.5,6L19.5,6C19.8,6 20,6.2 20,6.5L20,7.5Z"
        fill={color}
      />
    </Svg>
  );
}

/** Authentic 2017 Wattpad bottom-nav Profile silhouette (from `ic_nav_profile.xml`). */
export function NavProfileIcon({
  size = 23,
  color = TOKENS.colors.textTabInactive,
}: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M23.04,19.56L16.44,16.56C15.24,17.4 13.68,18 12,18C10.32,18 8.76,17.4 7.44,16.44L0.96,19.44C0.24,19.92 0,20.76 0,21.6L0,22.2C0,23.16 0.36,24 1.44,24L22.68,24C23.76,24 24,23.16 24,22.2L24,21.6C24,20.76 23.76,19.92 23.04,19.56Z"
        fill={color}
      />
      <Path
        d="M12,0C8.686,0 6,2.686 6,6C6,6.375 6.034,6.743 6.1,7.099L7.1,12C7.563,14.282 9.581,16 12,16C14.419,16 16.437,14.282 16.9,12L17.9,7.099C17.966,6.743 18,6.375 18,6C18,2.686 15.314,0 12,0Z"
        fill={color}
      />
    </Svg>
  );
}

/** Classic 2017 right-margin inline paragraph comment speech bubble. */
export function CommentBubbleIcon({
  count,
  active = false,
}: {
  count: number;
  active?: boolean;
}) {
  const fill = active
    ? TOKENS.colors.commentBubbleActive
    : TOKENS.colors.commentBubbleBg;
  const label = count > 999 ? "999+" : String(count);

  return (
    <View style={bubbleStyles.wrap}>
      <Svg width={30} height={26} viewBox="0 0 30 26" fill="none">
        <Path
          d="M3 1 H27 C28.65 1 30 2.35 30 4 V17 C30 18.65 28.65 20 27 20 H11 L5 25 V20 H3 C1.35 20 0 18.65 0 17 V4 C0 2.35 1.35 1 3 1 Z"
          fill={fill}
        />
      </Svg>
      <View style={bubbleStyles.labelBox} pointerEvents="none">
        <Text style={bubbleStyles.label} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </View>
  );
}

const bubbleStyles = StyleSheet.create({
  wrap: {
    width: 30,
    height: 26,
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  labelBox: {
    position: "absolute",
    top: 1,
    left: 2,
    right: 2,
    height: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "700",
    includeFontPadding: false,
  },
});
